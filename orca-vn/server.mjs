#!/usr/bin/env node
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  deletePreset,
  deleteProvider,
  loadConfig,
  redactConfigForClient,
  rememberProject,
  saveConfig,
  upsertPreset,
  upsertProvider,
} from './lib/config-store.mjs';
import { detectAgentHub, mergeAgentInventory, scanLocalAgents } from './lib/env-scanner.mjs';
import { createOrcaBridge } from './lib/orca-bridge.mjs';
import {
  analyzeProject,
  applyProjectSetup,
  validateOrcaConfig,
} from './lib/project-setup.mjs';
import { checkOllama, pullOllamaModel, quickChat, testProvider } from './lib/providers.mjs';
import { getSystemMemory, measureWorktreeDisk } from './lib/resource-monitor.mjs';
import {
  applySecurityHeaders,
  createSecurityContext,
  getLanIPv4Addresses,
  hasJsonContentType,
  isHostAllowed,
  isPinValid,
  validateSafePathInput,
} from './lib/security.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(HERE, 'public');
const DEFAULT_REPO_ROOT = resolve(HERE, '..');
const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload) {
  applySecurityHeaders(res, true);
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
  });
  res.end(body);
}

function sendStatic(res, reqMethod, filePath) {
  applySecurityHeaders(res, false);
  const ext = extname(filePath).toLowerCase();
  const ctype = MIME_TYPES[ext] || 'application/octet-stream';
  const buf = readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': ctype,
    'Content-Length': String(buf.length),
    'Cache-Control': 'no-cache',
  });
  if (reqMethod === 'HEAD') {
    res.end();
    return;
  }
  res.end(buf);
}

function readJsonBody(req) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        settled = true;
        const err = new Error('Dữ liệu gửi lên vượt quá giới hạn 1 MiB.');
        err.statusCode = 413;
        rejectPromise(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolvePromise({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('Payload JSON phải là object.');
          err.statusCode = 400;
          rejectPromise(err);
          return;
        }
        resolvePromise(parsed);
      } catch {
        const err = new Error('JSON gửi lên không hợp lệ.');
        err.statusCode = 400;
        rejectPromise(err);
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      rejectPromise(err);
    });
  });
}

async function safeBridgeCall(fn, fallback) {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

export function parseCliArgs(argv = process.argv.slice(2)) {
  const out = {
    port: Number(process.env.ORCA_VN_PORT || 4789),
    lan: false,
    pin: process.env.ORCA_VN_PIN || '',
    demo: process.env.ORCA_VN_DEMO === '1',
    noOpen: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--lan') {
      out.lan = true;
    } else if (arg === '--demo') {
      out.demo = true;
    } else if (arg === '--no-open') {
      out.noOpen = true;
    } else if (arg === '--port' && argv[i + 1]) {
      const p = Number(argv[i + 1]);
      if (Number.isInteger(p) && p >= 0 && p <= 65535) {
        out.port = p;
      }
      i += 1;
    } else if (arg.startsWith('--port=')) {
      const p = Number(arg.slice('--port='.length));
      if (Number.isInteger(p) && p >= 0 && p <= 65535) {
        out.port = p;
      }
    } else if (arg === '--pin' && argv[i + 1]) {
      out.pin = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--pin=')) {
      out.pin = arg.slice('--pin='.length);
    }
  }
  return out;
}

export function createOrcaVnServer({
  port = 4789,
  host,
  lan = false,
  pin = '',
  demo = false,
  configDir,
  repoRoot = DEFAULT_REPO_ROOT,
  bridge: customBridge,
} = {}) {
  let state = loadConfig(configDir);
  const security = createSecurityContext({ lan, pin });
  const listenHost = host || (security.lanMode ? '0.0.0.0' : '127.0.0.1');

  const bridge =
    customBridge ||
    createOrcaBridge({
      demo,
      customCliPath: state.orcaCliPath,
      defaultRepoPath: repoRoot,
    });

  function persist(nextState) {
    state = saveConfig(nextState, configDir);
    return state;
  }

  const logRequests = process.env.ORCA_VN_LOG_REQUESTS === '1';

  const server = createServer(async (req, res) => {
    if (logRequests) {
      res.on('finish', () => {
        console.log(`[http] ${req.method} ${req.url} -> ${res.statusCode} (host=${req.headers?.host || ''})`);
      });
    }
    try {
      if (!isHostAllowed(req, security)) {
        return sendJson(res, 403, { error: 'Host không được phép truy cập.' });
      }

      let parsedUrl;
      try {
        parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      } catch {
        return sendJson(res, 400, { error: 'URL không hợp lệ.' });
      }
      const pathname = decodeURIComponent(parsedUrl.pathname);

      // Static files (do not gate HTML/CSS/JS behind PIN so the PIN modal can render)
      if (!pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
        }
        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const resolved = resolve(PUBLIC_DIR, rel);
        if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + (process.platform === 'win32' ? '\\' : '/')) && !resolved.startsWith(PUBLIC_DIR + '/')) {
          return sendJson(res, 403, { error: 'Không có quyền truy cập đường dẫn này.' });
        }
        if (!existsSync(resolved) || !statSync(resolved).isFile()) {
          return sendJson(res, 404, { error: 'Không tìm thấy tệp tĩnh.' });
        }
        return sendStatic(res, req.method, resolved);
      }

      // API content-type guard on mutating requests
      if (['POST', 'PUT', 'DELETE'].includes(req.method || '') && !hasJsonContentType(req)) {
        return sendJson(res, 403, {
          error: 'Yêu cầu thay đổi dữ liệu phải dùng Content-Type: application/json.',
        });
      }

      // Public health & auth routes (before PIN check)
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          lanMode: security.lanMode,
          pinRequired: security.pinRequired,
          demoMode: Boolean(bridge.isDemo),
        });
      }

      if (req.method === 'POST' && pathname === '/api/auth/verify') {
        const body = await readJsonBody(req);
        const submittedPin = typeof body.pin === 'string' ? body.pin.trim() : '';
        const fakeReq = { headers: { 'x-orcavn-pin': submittedPin } };
        if (!isPinValid(fakeReq, security)) {
          return sendJson(res, 401, { ok: false, error: 'Mã PIN không đúng.' });
        }
        return sendJson(res, 200, { ok: true });
      }

      // Enforce PIN on all other API endpoints when --lan is active
      if (!isPinValid(req, security)) {
        return sendJson(res, 401, {
          ok: false,
          pinRequired: true,
          error: 'Yêu cầu mã PIN để truy cập qua mạng LAN.',
        });
      }

      // 1. Overview
      if (req.method === 'GET' && pathname === '/api/overview') {
        const orcaStatus = await bridge.detectOrca();
        const connected = orcaStatus.state === 'connected';
        const [repos, worktrees, runningAgents, ports, mcpServers] = connected
          ? await Promise.all([
              safeBridgeCall(() => bridge.listRepos(), []),
              safeBridgeCall(() => bridge.psWorktrees(), []),
              safeBridgeCall(() => bridge.listRunningAgents(), []),
              safeBridgeCall(() => bridge.listPorts(), []),
              safeBridgeCall(() => bridge.listMcp(), []),
            ])
          : [[], [], [], [], []];

        return sendJson(res, 200, {
          demoMode: Boolean(bridge.isDemo),
          orcaStatus,
          memory: getSystemMemory(),
          repos,
          worktrees,
          runningAgents,
          ports,
          agentHub: detectAgentHub(repoRoot, mcpServers),
          config: redactConfigForClient(state),
          repoRoot,
        });
      }

      // 2. Orca controls
      if (req.method === 'POST' && pathname === '/api/orca/open') {
        const result = await bridge.openOrca();
        const orcaStatus = await bridge.detectOrca();
        return sendJson(res, 200, { ...result, orcaStatus });
      }

      if (req.method === 'POST' && pathname === '/api/orca/cli-path') {
        const body = await readJsonBody(req);
        const rawPath = typeof body.cliPath === 'string' ? body.cliPath.trim() : '';
        if (rawPath) {
          const check = validateSafePathInput(rawPath);
          if (!check.ok) return sendJson(res, 400, { error: check.error });
        }
        const resolution = bridge.setCustomCliPath(rawPath);
        persist({ ...state, orcaCliPath: rawPath });
        const orcaStatus = await bridge.detectOrca();
        return sendJson(res, 200, { resolution, orcaStatus });
      }

      // 3. Models, Agents, Accounts, Providers, Presets, Quick Chat
      if (req.method === 'GET' && pathname === '/api/models') {
        const orcaStatus = await bridge.detectOrca();
        const connected = orcaStatus.state === 'connected';
        const [orcaInstalled, accounts, localAgents, ollama] = await Promise.all([
          connected ? safeBridgeCall(() => bridge.listInstalledAgents(), []) : Promise.resolve([]),
          connected ? safeBridgeCall(() => bridge.listAccounts(), {}) : Promise.resolve({}),
          scanLocalAgents(),
          checkOllama(state.ollamaHost),
        ]);

        return sendJson(res, 200, {
          demoMode: Boolean(bridge.isDemo),
          orcaConnected: connected,
          agents: mergeAgentInventory(orcaInstalled, localAgents),
          accounts,
          ollama,
          config: redactConfigForClient(state),
        });
      }

      if (req.method === 'GET' && pathname === '/api/models/catalog') {
        const agent = parsedUrl.searchParams.get('agent') || '';
        const worktree = parsedUrl.searchParams.get('worktree') || '';
        if (!agent.trim()) {
          return sendJson(res, 400, { error: 'Thiếu tham số agent.' });
        }
        const catalog = await bridge.listAgentModels({
          agent: agent.trim(),
          worktree: worktree.trim() || undefined,
        });
        return sendJson(res, 200, catalog);
      }

      if (req.method === 'POST' && pathname === '/api/accounts/select') {
        const body = await readJsonBody(req);
        const agent = String(body.agent || '').trim();
        const account = String(body.account || '').trim();
        if (!agent || !account) {
          return sendJson(res, 400, { error: 'Cần chọn agent và tài khoản muốn chuyển.' });
        }
        const result = await bridge.selectAccount({ agent, account });
        return sendJson(res, 200, { ok: true, result });
      }

      if (req.method === 'POST' && pathname === '/api/providers') {
        const body = await readJsonBody(req);
        const { state: next, provider } = upsertProvider(state, body);
        persist(next);
        const redacted = redactConfigForClient(state);
        return sendJson(res, 200, {
          ok: true,
          provider: redacted.providers.find((p) => p.id === provider.id),
          config: redacted,
        });
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/providers/')) {
        const id = decodeURIComponent(pathname.slice('/api/providers/'.length)).trim();
        const { state: next, removed } = deleteProvider(state, id);
        persist(next);
        return sendJson(res, 200, { ok: true, removed, config: redactConfigForClient(state) });
      }

      if (req.method === 'POST' && pathname === '/api/providers/test') {
        const body = await readJsonBody(req);
        let providerTarget = null;
        if (body.providerId === 'local-ollama') {
          providerTarget = {
            kind: 'ollama',
            baseUrl: body.baseUrl || state.ollamaHost,
          };
        } else if (body.providerId) {
          providerTarget = state.providers.find((p) => p.id === body.providerId);
          if (!providerTarget) {
            return sendJson(res, 404, { error: 'Không tìm thấy nhà cung cấp đã lưu.' });
          }
        } else {
          providerTarget = {
            kind: body.kind === 'ollama' ? 'ollama' : 'openai-compatible',
            baseUrl: body.baseUrl || state.ollamaHost,
            apiKey: body.apiKey || '',
          };
        }
        const result = await testProvider(providerTarget);
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && pathname === '/api/ollama/pull') {
        const body = await readJsonBody(req);
        const hostUrl = String(body.host || state.ollamaHost || '').trim();
        const model = String(body.model || '').trim();
        const result = await pullOllamaModel(hostUrl, model);
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'POST' && pathname === '/api/chat/quick') {
        const body = await readJsonBody(req);
        let provider = null;
        if (body.providerId && body.providerId !== 'local-ollama') {
          provider = state.providers.find((p) => p.id === body.providerId);
          if (!provider) {
            return sendJson(res, 404, { error: 'Không tìm thấy nhà cung cấp được chọn.' });
          }
        }
        const result = await quickChat({
          provider,
          ollamaHost: state.ollamaHost,
          model: body.model,
          messages: body.messages,
        });
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'POST' && pathname === '/api/presets') {
        const body = await readJsonBody(req);
        const { state: next, preset } = upsertPreset(state, body);
        persist(next);
        return sendJson(res, 200, { ok: true, preset, config: redactConfigForClient(state) });
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/presets/')) {
        const id = decodeURIComponent(pathname.slice('/api/presets/'.length)).trim();
        const { state: next, removed } = deletePreset(state, id);
        persist(next);
        return sendJson(res, 200, { ok: true, removed, config: redactConfigForClient(state) });
      }

      // 4. Repos, Worktrees, Agents
      if (req.method === 'POST' && pathname === '/api/repos/add') {
        const body = await readJsonBody(req);
        const pathCheck = validateSafePathInput(body.projectPath);
        if (!pathCheck.ok) {
          return sendJson(res, 400, { error: pathCheck.error });
        }
        const repo = await bridge.addRepo({
          projectPath: resolve(pathCheck.value),
          kind: body.kind === 'folder' ? 'folder' : 'git',
        });
        persist(rememberProject(state, resolve(pathCheck.value)));
        return sendJson(res, 200, { ok: true, repo, config: redactConfigForClient(state) });
      }

      if (req.method === 'POST' && pathname === '/api/worktrees/create') {
        const body = await readJsonBody(req);
        const result = await bridge.createWorktree({
          repo: body.repo,
          name: body.name,
          agent: body.agent,
          model: body.model,
          effort: body.effort,
          surface: body.surface,
          prompt: body.prompt,
          setup: body.setup,
          branch: body.branch,
          baseBranch: body.baseBranch,
        });
        return sendJson(res, 200, { ok: true, result });
      }

      if (req.method === 'POST' && pathname === '/api/worktrees/activate') {
        const body = await readJsonBody(req);
        const selector = String(body.selector || '').trim();
        if (!selector) {
          return sendJson(res, 400, { error: 'Thiếu worktree selector.' });
        }
        const result = await bridge.activateWorktree({ selector });
        return sendJson(res, 200, { ok: true, result });
      }

      if (req.method === 'POST' && pathname === '/api/worktrees/remove') {
        const body = await readJsonBody(req);
        if (body.confirm !== true) {
          return sendJson(res, 400, {
            error: 'Thao tác xóa worktree cần xác nhận (confirm: true).',
          });
        }
        const selector = String(body.selector || '').trim();
        if (!selector) {
          return sendJson(res, 400, { error: 'Thiếu worktree selector để xóa.' });
        }
        const result = await bridge.removeWorktree({ selector, force: Boolean(body.force) });
        return sendJson(res, 200, { ok: true, result });
      }

      if (req.method === 'POST' && pathname === '/api/agents/launch') {
        const body = await readJsonBody(req);
        if (!body.agent) {
          return sendJson(res, 400, { error: 'Cần chọn agent để chạy.' });
        }
        const result = await bridge.launchAgent({
          agent: body.agent,
          worktree: body.worktree,
          model: body.model,
          effort: body.effort,
          surface: body.surface,
          prompt: body.prompt,
          focus: Boolean(body.focus),
        });
        return sendJson(res, 200, { ok: true, result });
      }

      if (req.method === 'GET' && pathname === '/api/agents/read') {
        const id = parsedUrl.searchParams.get('id') || '';
        const limit = Number(parsedUrl.searchParams.get('limit') || 20);
        if (!id.trim()) {
          return sendJson(res, 400, { error: 'Thiếu mã phiên agent (id).' });
        }
        const result = await bridge.readAgent({ id: id.trim(), limit });
        return sendJson(res, 200, { ok: true, data: result });
      }

      if (req.method === 'POST' && pathname === '/api/agents/send') {
        const body = await readJsonBody(req);
        const id = String(body.id || '').trim();
        const text = String(body.text || '').trim();
        if (!id || !text) {
          return sendJson(res, 400, { error: 'Cần mã phiên agent và nội dung tin nhắn.' });
        }
        const result = await bridge.sendAgent({ id, text });
        return sendJson(res, 200, { ok: true, result });
      }

      if (req.method === 'POST' && pathname === '/api/files/open-changed') {
        const body = await readJsonBody(req);
        const worktree = String(body.worktree || '').trim();
        if (!worktree) {
          return sendJson(res, 400, { error: 'Thiếu worktree để mở file đã sửa.' });
        }
        const result = await bridge.openChangedFiles({ worktree });
        return sendJson(res, 200, { ok: true, result });
      }

      // 5. Project Setup
      if (req.method === 'POST' && pathname === '/api/setup/analyze') {
        const body = await readJsonBody(req);
        const check = validateSafePathInput(body.projectPath);
        if (!check.ok) {
          return sendJson(res, 400, { error: check.error });
        }
        const targetOs = body.targetOs === 'win32' || body.targetOs === 'posix' ? body.targetOs : process.platform;
        const analysis = await analyzeProject(check.value, { targetOs });
        persist(rememberProject(state, analysis.projectPath));
        return sendJson(res, 200, { ok: true, analysis, config: redactConfigForClient(state) });
      }

      if (req.method === 'POST' && pathname === '/api/setup/validate') {
        const body = await readJsonBody(req);
        const validation = await validateOrcaConfig({
          projectPath: typeof body.projectPath === 'string' ? body.projectPath.trim() : '',
          yamlText: typeof body.yamlText === 'string' ? body.yamlText : '',
          includeText: typeof body.includeText === 'string' ? body.includeText : '',
        });
        return sendJson(res, 200, { ok: true, validation });
      }

      if (req.method === 'POST' && pathname === '/api/setup/apply') {
        const body = await readJsonBody(req);
        const check = validateSafePathInput(body.projectPath);
        if (!check.ok) {
          return sendJson(res, 400, { error: check.error });
        }
        const applied = await applyProjectSetup({
          projectPath: check.value,
          yamlText: typeof body.yamlText === 'string' ? body.yamlText : '',
          includeText: typeof body.includeText === 'string' ? body.includeText : '',
          createBackup: body.createBackup !== false,
        });
        persist(rememberProject(state, resolve(check.value)));
        return sendJson(res, 200, { ok: true, ...applied, config: redactConfigForClient(state) });
      }

      // 6. Resources & RAM/Disk Optimization
      if (req.method === 'GET' && pathname === '/api/resources') {
        const orcaStatus = await bridge.detectOrca();
        const connected = orcaStatus.state === 'connected';
        const [worktrees, terminals, cleanupReport] = connected
          ? await Promise.all([
              safeBridgeCall(() => bridge.psWorktrees(), []),
              safeBridgeCall(() => bridge.listTerminals(), []),
              safeBridgeCall(() => bridge.cleanupReport(), null),
            ])
          : [[], [], null];

        return sendJson(res, 200, {
          demoMode: Boolean(bridge.isDemo),
          orcaStatus,
          memory: getSystemMemory(),
          worktrees,
          terminals,
          cleanupReport,
          refreshMode: state.refreshMode,
        });
      }

      if (req.method === 'POST' && pathname === '/api/resources/scan-disk') {
        const body = await readJsonBody(req);
        const paths = Array.isArray(body.paths) ? body.paths : [];
        let targets = paths.filter((p) => typeof p === 'string' && p.trim());
        if (targets.length === 0) {
          const orcaStatus = await bridge.detectOrca();
          if (orcaStatus.state === 'connected') {
            const wts = await safeBridgeCall(() => bridge.psWorktrees(), []);
            targets = wts.map((w) => w.path).filter(Boolean);
          }
        }
        const sharedTargetCache = new Map();
        const scans = [];
        for (const p of targets.slice(0, 30)) {
          scans.push(await measureWorktreeDisk(p, { sharedTargetCache }));
        }
        const totalOwnBytes = scans.reduce((s, r) => s + r.ownBytes, 0);
        const totalSavedBytes = scans.reduce((s, r) => s + r.totalSavedBytes, 0);
        return sendJson(res, 200, {
          ok: true,
          scans,
          totalOwnBytes,
          totalSavedBytes,
        });
      }

      if (req.method === 'POST' && pathname === '/api/resources/close-terminals') {
        const body = await readJsonBody(req);
        const selector = String(body.selector || '').trim();
        if (!selector) {
          return sendJson(res, 400, { error: 'Thiếu worktree selector để đóng terminal.' });
        }
        const result = await bridge.closeWorktreeTerminals({ selector });
        return sendJson(res, 200, { ok: true, result });
      }

      if (req.method === 'GET' && pathname === '/api/resources/cleanup-preview') {
        const preview = await bridge.cleanupPreview();
        return sendJson(res, 200, { ok: true, preview });
      }

      if (req.method === 'POST' && pathname === '/api/resources/cleanup-run') {
        const body = await readJsonBody(req);
        if (body.confirm !== true) {
          return sendJson(res, 400, {
            error: 'Chạy dọn dẹp tự động cần xác nhận (confirm: true).',
          });
        }
        const result = await bridge.cleanupRun();
        return sendJson(res, 200, { ok: true, result });
      }

      // 7. General Settings
      if (req.method === 'POST' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const patch = { ...state };
        if (body.refreshMode === 'smart' || body.refreshMode === 'manual') {
          patch.refreshMode = body.refreshMode;
        }
        if (typeof body.ollamaHost === 'string' && body.ollamaHost.trim()) {
          patch.ollamaHost = body.ollamaHost.trim().replace(/\/+$/, '');
        }
        if (typeof body.orcaCliPath === 'string') {
          patch.orcaCliPath = body.orcaCliPath.trim();
          bridge.setCustomCliPath(patch.orcaCliPath);
        }
        persist(patch);
        return sendJson(res, 200, { ok: true, config: redactConfigForClient(state) });
      }

      return sendJson(res, 404, { error: `Không tìm thấy API: ${pathname}` });
    } catch (err) {
      const status = Number(err?.statusCode) || (err?.validation ? 400 : 500);
      return sendJson(res, status, {
        error: err instanceof Error ? err.message : String(err),
        code: err?.code || undefined,
        validation: err?.validation || undefined,
      });
    }
  });

  return {
    server,
    security,
    bridge,
    listenHost,
    port,
    start() {
      return new Promise((resolveStart, rejectStart) => {
        server.once('error', rejectStart);
        server.listen(port, listenHost, () => {
          server.off('error', rejectStart);
          const addr = server.address();
          const actualPort = typeof addr === 'object' && addr ? addr.port : port;
          resolveStart({ port: actualPort, host: listenHost, security });
        });
      });
    },
    stop() {
      return new Promise((resolveStop) => {
        server.close(() => resolveStop());
      });
    },
  };
}

function tryOpenBrowser(url) {
  if (process.platform === 'win32') {
    execFile('cmd.exe', ['/d', '/s', '/c', 'start', '', url], { windowsHide: true }, () => {});
  } else if (process.platform === 'darwin') {
    execFile('open', [url], () => {});
  } else {
    execFile('xdg-open', [url], () => {});
  }
}

async function runCli() {
  const args = parseCliArgs();
  const app = createOrcaVnServer({
    port: args.port,
    lan: args.lan,
    pin: args.pin,
    demo: args.demo,
  });

  try {
    const info = await app.start();
    const localUrl = `http://127.0.0.1:${info.port}`;
    console.log('\n==================================================');
    console.log('  OrcaVN — Lop chay & toi uu Orca (Tieng Viet)');
    console.log('==================================================');
    if (args.demo) {
      console.log('  Che do: DEMO (--demo)');
    }
    console.log(`  Tren may nay:  ${localUrl}`);
    if (info.security.lanMode) {
      const ips = info.security.lanIps.length ? info.security.lanIps : getLanIPv4Addresses();
      for (const ip of ips) {
        console.log(`  Cung Wi-Fi/LAN: http://${ip}:${info.port}`);
      }
      console.log(`  Ma PIN truy cap LAN: ${info.security.pin}`);
    } else {
      console.log('  Bao mat: Chi cho phep may cuc bo (127.0.0.1). Them --lan de mo cho dien thoai.');
    }
    console.log('  Nhan Ctrl+C de dung.\n');

    if (!args.noOpen) {
      tryOpenBrowser(localUrl);
    }
  } catch (err) {
    console.error(`Khong the khoi dong OrcaVN: ${err instanceof Error ? err.message : String(err)}`);
    if (err && err.code === 'EADDRINUSE') {
      console.error(`Cong ${args.port} dang ban. Thu chay voi --port 4790.`);
    }
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli();
}
