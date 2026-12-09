import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import pathModule, { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function pathApiFor(platform) {
  return platform === 'win32' ? pathModule.win32 : pathModule.posix;
}

export function getOrcaUserDataPath(
  platform = process.platform,
  homeDir = homedir(),
  env = process.env
) {
  if (env.ORCA_USER_DATA_PATH) {
    return env.ORCA_USER_DATA_PATH;
  }
  const p = pathApiFor(platform);
  if (platform === 'darwin') {
    return p.join(homeDir, 'Library', 'Application Support', 'orca');
  }
  if (platform === 'win32') {
    const appData = env.APPDATA || p.join(homeDir, 'AppData', 'Roaming');
    return p.join(appData, 'orca');
  }
  return p.join(env.XDG_CONFIG_HOME || p.join(homeDir, '.config'), 'orca');
}

function searchPathForBinary(binaryNames, pathEnv, existsFn, platform = process.platform) {
  const p = pathApiFor(platform);
  const dirs = (pathEnv || '').split(p.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of binaryNames) {
      const candidate = p.join(dir, name);
      if (existsFn(candidate)) {
        return candidate;
      }
    }
  }
  return '';
}

export function getWindowsOrcaCandidates(env = process.env, homeDir = homedir()) {
  const w = pathModule.win32;
  const localAppData = env.LOCALAPPDATA || w.join(homeDir, 'AppData', 'Local');
  const userProfile = env.USERPROFILE || homeDir;
  return [
    w.join(localAppData, 'Programs', 'orca', 'resources', 'bin', 'orca.cmd'),
    w.join(localAppData, 'Programs', 'orca', 'resources', 'bin', 'orca.exe'),
    w.join(localAppData, 'orca', 'bin', 'orca.cmd'),
    w.join(localAppData, 'orca', 'bin', 'orca.exe'),
    w.join(userProfile, '.orca', 'bin', 'orca.cmd'),
    w.join(userProfile, '.orca', 'bin', 'orca.exe'),
  ];
}

export function resolveOrcaCli({
  customPath = '',
  platform = process.platform,
  env = process.env,
  homeDir = homedir(),
  existsFn = existsSync,
} = {}) {
  const p = pathApiFor(platform);
  const userDataPath = getOrcaUserDataPath(platform, homeDir, env);
  const userDataExists = existsFn(userDataPath);

  const manual = typeof customPath === 'string' ? customPath.trim() : '';
  if (manual) {
    if (existsFn(manual)) {
      return {
        found: true,
        path: manual,
        source: 'custom',
        userDataPath,
        userDataExists,
      };
    }
    return {
      found: false,
      path: '',
      source: 'custom_missing',
      customMissingPath: manual,
      userDataPath,
      userDataExists,
    };
  }

  const envPath = typeof env.ORCA_CLI_PATH === 'string' ? env.ORCA_CLI_PATH.trim() : '';
  if (envPath && existsFn(envPath)) {
    return {
      found: true,
      path: envPath,
      source: 'env',
      userDataPath,
      userDataExists,
    };
  }

  // IMPORTANT: On Linux, GNOME Orca screen reader owns /usr/bin/orca.
  // Orca IDE registers itself strictly as `orca-ide` on Linux.
  let binNames;
  if (platform === 'linux') {
    binNames = ['orca-ide'];
  } else if (platform === 'win32') {
    binNames = ['orca.cmd', 'orca.exe', 'orca.bat'];
  } else {
    binNames = ['orca'];
  }

  const fromPath = searchPathForBinary(binNames, env.PATH || env.Path || '', existsFn, platform);
  if (fromPath) {
    return {
      found: true,
      path: fromPath,
      source: 'path',
      userDataPath,
      userDataExists,
    };
  }

  if (platform === 'linux') {
    const linuxCandidate = p.join(homeDir, '.local', 'bin', 'orca-ide');
    if (existsFn(linuxCandidate)) {
      return {
        found: true,
        path: linuxCandidate,
        source: 'linux_local_bin',
        userDataPath,
        userDataExists,
      };
    }
  }

  if (platform === 'win32') {
    for (const candidate of getWindowsOrcaCandidates(env, homeDir)) {
      if (existsFn(candidate)) {
        return {
          found: true,
          path: candidate,
          source: 'windows_fallback',
          userDataPath,
          userDataExists,
        };
      }
    }
  }

  return {
    found: false,
    path: '',
    source: 'not_found',
    userDataPath,
    userDataExists,
  };
}

export function translateOrcaError(rawMessage, code = '') {
  const msg = String(rawMessage || '').trim();
  const lower = msg.toLowerCase();
  if (code === 'ENOENT' || lower.includes('enoent')) {
    return 'Không tìm thấy file chạy Orca CLI. Hãy bật Register Orca CLI trong Orca hoặc chỉ đường dẫn thủ công.';
  }
  if (lower.includes('runtime_unavailable') || lower.includes('not running') || lower.includes('could not read orca runtime')) {
    return 'Ứng dụng Orca đang tắt hoặc chưa sẵn sàng. Bấm "Mở Orca" để khởi động rồi thử lại.';
  }
  if (lower.includes('incompatible_runtime')) {
    return 'Phiên bản Orca trên máy chưa hỗ trợ lệnh này. Hãy cập nhật Orca lên bản mới hơn.';
  }
  if (lower.includes('timeout') || lower.includes('timed out') || code === 'ETIMEDOUT') {
    return 'Lệnh Orca chờ quá lâu không phản hồi. Hãy kiểm tra trạng thái Orca và thử lại.';
  }
  if (lower.includes('already exists') || lower.includes('worktree_exists')) {
    return `Worktree hoặc nhánh đã tồn tại (${msg}).`;
  }
  if (lower.includes('notsignedin') || lower.includes('signed out')) {
    return 'Tài khoản AI trên máy chưa đăng nhập. Hãy đăng nhập CLI của hãng trước khi lấy danh sách model.';
  }
  return msg || 'Lỗi không xác định từ Orca CLI.';
}

export function parseJsonEnvelope(stdout) {
  const text = String(stdout || '').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    // Some commands may emit trailing warnings/logs; extract first JSON object/array line from bottom
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (lines[i].startsWith('{') || lines[i].startsWith('[')) {
        try {
          return JSON.parse(lines[i]);
        } catch {
          // continue searching
        }
      }
    }
    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(text.slice(firstBrace, lastBrace + 1));
      } catch {
        // ignore
      }
    }
    throw new Error('Orca CLI trả về dữ liệu không phải JSON hợp lệ.');
  }
}

function unwrapResult(parsed) {
  if (parsed && typeof parsed === 'object' && 'result' in parsed) {
    return parsed.result;
  }
  return parsed;
}

async function defaultExecRunner(cliPath, args, { timeoutMs = 20000, platform = process.platform, env = process.env } = {}) {
  const lower = cliPath.toLowerCase();
  const needsCmdWrapper = platform === 'win32' && (lower.endsWith('.cmd') || lower.endsWith('.bat'));
  const file = needsCmdWrapper ? env.ComSpec || 'cmd.exe' : cliPath;
  const finalArgs = needsCmdWrapper ? ['/d', '/s', '/c', cliPath, ...args] : args;

  return execFileAsync(file, finalArgs, {
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });
}

function createDemoState(defaultRepoPath = process.cwd()) {
  const repoId = 'repo-demo-nexus';
  const wt1Path = join(defaultRepoPath, '.worktrees', 'fix-login');
  const wt2Path = join(defaultRepoPath, '.worktrees', 'toi-uu-ui');
  return {
    repos: [
      {
        id: repoId,
        name: 'NexusAI-WorkRoom',
        path: defaultRepoPath,
        kind: 'git',
        baseRef: 'main',
      },
    ],
    worktrees: [
      {
        id: 'wt-demo-1',
        name: 'fix-login',
        branch: 'orca/fix-login',
        path: wt1Path,
        repoId,
        repoName: 'NexusAI-WorkRoom',
        status: 'in_progress',
        unread: true,
        terminalCount: 2,
      },
      {
        id: 'wt-demo-2',
        name: 'toi-uu-ui',
        branch: 'orca/toi-uu-ui',
        path: wt2Path,
        repoId,
        repoName: 'NexusAI-WorkRoom',
        status: 'done',
        unread: false,
        terminalCount: 1,
      },
    ],
    installedAgents: [
      { id: 'claude', name: 'Claude Code', default: true },
      { id: 'codex', name: 'Codex CLI', default: false },
      { id: 'gemini', name: 'Gemini CLI', default: false },
      { id: 'opencode', name: 'OpenCode', default: false },
    ],
    modelsByAgent: {
      claude: [
        { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5', isDefault: true },
        { id: 'claude-opus-4-5', label: 'Claude Opus 4.5', isDefault: false },
        { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', isDefault: false },
      ],
      codex: [
        { id: 'gpt-5-codex', label: 'GPT-5 Codex', isDefault: true },
        { id: 'gpt-5-mini', label: 'GPT-5 Mini', isDefault: false },
      ],
      gemini: [
        { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', isDefault: true },
        { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', isDefault: false },
      ],
      opencode: [
        { id: 'opencode/default', label: 'OpenCode Default', isDefault: true },
      ],
    },
    accounts: {
      claude: [
        { id: 'acc-claude-1', email: 'hoang@workspace.dev', label: 'Tài khoản chính', active: true },
        { id: 'system', email: 'system', label: 'Đăng nhập hệ thống', active: false },
      ],
      codex: [
        { id: 'system', email: 'system', label: 'Đăng nhập hệ thống', active: true },
      ],
    },
    agents: [
      {
        id: 'orca_session_id:demo-sess-1',
        sessionId: 'demo-sess-1',
        agent: 'claude',
        model: 'claude-sonnet-4-5',
        surface: 'chat',
        state: 'working',
        worktreeId: 'wt-demo-1',
        worktreeName: 'fix-login',
        branch: 'orca/fix-login',
        title: 'Sửa luồng đăng nhập & token',
        messages: [
          { role: 'user', text: 'Kiểm tra lỗi hết hạn phiên đăng nhập khi refresh trang.' },
          { role: 'assistant', text: 'Mình đã kiểm tra middleware xác thực và đang bổ sung cơ chế gia hạn token tự động + test hồi quy.' },
        ],
      },
      {
        id: 'orca_session_id:demo-sess-2',
        sessionId: 'demo-sess-2',
        agent: 'codex',
        model: 'gpt-5-codex',
        surface: 'chat',
        state: 'done',
        worktreeId: 'wt-demo-2',
        worktreeName: 'toi-uu-ui',
        branch: 'orca/toi-uu-ui',
        title: 'Tối ưu bảng điều khiển tiếng Việt',
        messages: [
          { role: 'user', text: 'Rà soát responsive cho màn hình điện thoại.' },
          { role: 'assistant', text: 'Đã hoàn tất chỉnh bố cục responsive cho chiều rộng 390px và kiểm tra lại thanh điều hướng.' },
        ],
      },
    ],
    ports: [
      {
        port: 4173,
        pid: 18420,
        processName: 'node',
        connectHost: '127.0.0.1',
        protocol: 'http',
        advertisedUrl: 'http://127.0.0.1:4173',
        worktreeName: 'toi-uu-ui',
      },
    ],
    mcpServers: [
      { name: 'agent_hub', transport: 'stdio', enabled: true },
    ],
  };
}

export function createOrcaBridge({
  demo = false,
  customCliPath = '',
  platform = process.platform,
  env = process.env,
  homeDir = homedir(),
  existsFn = existsSync,
  runner = defaultExecRunner,
  defaultRepoPath = process.cwd(),
} = {}) {
  let overridePath = customCliPath;
  const demoState = demo ? createDemoState(defaultRepoPath) : null;

  function getResolution() {
    return resolveOrcaCli({
      customPath: overridePath,
      platform,
      env,
      homeDir,
      existsFn,
    });
  }

  function setCustomCliPath(nextPath) {
    overridePath = typeof nextPath === 'string' ? nextPath.trim() : '';
    return getResolution();
  }

  async function runOrca(args, { timeoutMs = 20000 } = {}) {
    const res = getResolution();
    if (!res.found) {
      if (res.userDataExists) {
        const err = new Error('Đã phát hiện Orca trên máy nhưng chưa bật Orca CLI.');
        err.code = 'CLI_NOT_REGISTERED';
        throw err;
      }
      const err = new Error('Không tìm thấy Orca CLI trên máy.');
      err.code = 'CLI_NOT_FOUND';
      throw err;
    }

    try {
      const { stdout, stderr } = await runner(res.path, args, {
        timeoutMs,
        platform,
        env,
      });
      const parsed = parseJsonEnvelope(stdout);
      if (parsed && parsed.ok === false) {
        const code = parsed.error?.code || '';
        const rawMsg = parsed.error?.message || stderr || 'Lệnh Orca thất bại.';
        const err = new Error(translateOrcaError(rawMsg, code));
        err.code = code || 'ORCA_RPC_ERROR';
        err.raw = parsed;
        throw err;
      }
      return {
        raw: parsed,
        result: unwrapResult(parsed),
      };
    } catch (err) {
      if (err && (err.code === 'CLI_NOT_REGISTERED' || err.code === 'CLI_NOT_FOUND' || err.code === 'ORCA_RPC_ERROR')) {
        throw err;
      }
      const rawMessage = err?.stderr || err?.stdout || err?.message || String(err);
      let parsedErr = null;
      if (typeof err?.stdout === 'string' && err.stdout.trim().startsWith('{')) {
        try {
          parsedErr = JSON.parse(err.stdout);
        } catch {
          // ignore
        }
      }
      const code = parsedErr?.error?.code || err?.code || '';
      const msg = parsedErr?.error?.message || rawMessage;
      const wrapped = new Error(translateOrcaError(msg, code));
      wrapped.code = code || 'ORCA_EXEC_ERROR';
      throw wrapped;
    }
  }

  async function detectOrca() {
    const resolution = getResolution();
    if (demo) {
      return {
        demoMode: true,
        state: 'connected',
        cliFound: true,
        cliPath: 'demo://orca-cli',
        source: 'demo',
        userDataPath: resolution.userDataPath,
        userDataExists: true,
        runtimeReachable: true,
        version: 'demo-1.4',
        message: 'Đang chạy ở chế độ mô phỏng (--demo) để thử nghiệm giao diện.',
      };
    }

    if (!resolution.found) {
      if (resolution.userDataExists) {
        return {
          demoMode: false,
          state: 'cli_not_registered',
          cliFound: false,
          cliPath: '',
          source: resolution.source,
          customMissingPath: resolution.customMissingPath || '',
          userDataPath: resolution.userDataPath,
          userDataExists: true,
          runtimeReachable: false,
          version: null,
          message:
            'Đã tìm thấy Orca trên máy nhưng chưa bật Orca CLI. Hãy mở Orca → Settings → General → Orca CLI → Register.',
        };
      }
      return {
        demoMode: false,
        state: 'not_found',
        cliFound: false,
        cliPath: '',
        source: resolution.source,
        customMissingPath: resolution.customMissingPath || '',
        userDataPath: resolution.userDataPath,
        userDataExists: false,
        runtimeReachable: false,
        version: null,
        message:
          'Chưa phát hiện Orca hoặc Orca CLI. Bạn vẫn dùng được phần quét AI cục bộ, Ollama và Setup Môi trường.',
      };
    }

    try {
      const { result } = await runOrca(['status', '--json'], { timeoutMs: 8000 });
      const runtimeReachable = Boolean(result?.runtime?.reachable ?? result?.running ?? true);
      return {
        demoMode: false,
        state: runtimeReachable ? 'connected' : 'stopped',
        cliFound: true,
        cliPath: resolution.path,
        source: resolution.source,
        userDataPath: resolution.userDataPath,
        userDataExists: true,
        runtimeReachable,
        version: result?.version || result?.appVersion || null,
        rawStatus: result,
        message: runtimeReachable
          ? 'Đã kết nối trực tiếp với Orca trên máy.'
          : 'Đã thấy Orca CLI nhưng ứng dụng Orca chưa mở.',
      };
    } catch (err) {
      return {
        demoMode: false,
        state: 'stopped',
        cliFound: true,
        cliPath: resolution.path,
        source: resolution.source,
        userDataPath: resolution.userDataPath,
        userDataExists: resolution.userDataExists,
        runtimeReachable: false,
        version: null,
        message: err.message || 'Orca chưa chạy. Bấm "Mở Orca" để khởi động.',
      };
    }
  }

  async function openOrca() {
    if (demo) {
      return { demoMode: true, opened: true, message: 'Đã giả lập mở cửa sổ Orca (chế độ demo).' };
    }
    const { result } = await runOrca(['open', '--json'], { timeoutMs: 25000 });
    return { opened: true, result, message: 'Đã mở Orca và kết nối thành công.' };
  }

  async function listRepos() {
    if (demo) return demoState.repos;
    const { result } = await runOrca(['repo', 'list', '--json']);
    return Array.isArray(result) ? result : result?.repos || [];
  }

  async function addRepo({ projectPath, kind = 'git' }) {
    if (demo) {
      const existing = demoState.repos.find((r) => r.path === projectPath);
      if (existing) return existing;
      const name = projectPath.split(/[\\/]/).filter(Boolean).pop() || 'project';
      const created = {
        id: `repo-${Date.now().toString(36)}`,
        name,
        path: projectPath,
        kind: kind === 'folder' ? 'folder' : 'git',
        baseRef: 'main',
      };
      demoState.repos.push(created);
      return created;
    }
    const args = ['repo', 'add', '--path', projectPath];
    if (kind === 'folder') {
      args.push('--kind', 'folder');
    }
    args.push('--json');
    const { result } = await runOrca(args);
    return result?.repo || result;
  }

  async function listWorktrees({ repo } = {}) {
    if (demo) {
      return repo
        ? demoState.worktrees.filter((w) => w.repoId === repo || `id:${w.repoId}` === repo)
        : demoState.worktrees;
    }
    const args = ['worktree', 'list'];
    if (repo) args.push('--repo', repo);
    args.push('--json');
    const { result } = await runOrca(args);
    return Array.isArray(result) ? result : result?.worktrees || [];
  }

  async function psWorktrees() {
    if (demo) return demoState.worktrees;
    const { result } = await runOrca(['worktree', 'ps', '--json']);
    return Array.isArray(result) ? result : result?.worktrees || [];
  }

  async function createWorktree({
    repo,
    name,
    agent,
    model,
    effort,
    surface,
    prompt,
    setup,
    branch,
    baseBranch,
  } = {}) {
    if (demo) {
      const targetRepo =
        demoState.repos.find((r) => r.id === repo || `id:${r.id}` === repo || r.path === repo) ||
        demoState.repos[0];
      const wtName = (name && name.trim()) || `viec-${demoState.worktrees.length + 1}`;
      const wtId = `wt-${Date.now().toString(36)}`;
      const created = {
        id: wtId,
        name: wtName,
        branch: branch || `orca/${wtName}`,
        path: join(targetRepo.path, '.worktrees', wtName),
        repoId: targetRepo.id,
        repoName: targetRepo.name,
        status: 'in_progress',
        unread: false,
        terminalCount: 1,
      };
      demoState.worktrees.unshift(created);
      if (agent) {
        const sessId = `demo-sess-${Date.now().toString(36)}`;
        const newAgent = {
          id: `orca_session_id:${sessId}`,
          sessionId: sessId,
          agent,
          model: model || 'default',
          surface: surface || 'chat',
          state: prompt ? 'working' : 'done',
          worktreeId: wtId,
          worktreeName: wtName,
          branch: created.branch,
          title: wtName,
          messages: prompt
            ? [
                { role: 'user', text: prompt },
                {
                  role: 'assistant',
                  text: `[Chế độ demo] Đã nhận nhiệm vụ trên worktree "${wtName}" bằng ${agent}.`,
                },
              ]
            : [],
        };
        demoState.agents.unshift(newAgent);
      }
      return { worktree: created, demoMode: true };
    }

    const args = ['worktree', 'create'];
    if (repo) args.push('--repo', repo);
    if (name) args.push('--name', name);
    if (branch) args.push('--branch', branch);
    if (baseBranch) args.push('--base-branch', baseBranch);
    if (agent) args.push('--agent', agent);
    if (model) {
      args.push('--model', model);
      // Orca CLI contract: --effort requires --model
      if (effort) args.push('--effort', effort);
    }
    if (surface === 'chat' || surface === 'terminal') {
      args.push('--surface', surface);
    }
    if (prompt) args.push('--prompt', prompt);
    if (setup === 'run' || setup === 'skip' || setup === 'inherit') {
      args.push('--setup', setup);
    }
    args.push('--json');
    const { result } = await runOrca(args, { timeoutMs: 45000 });
    return result;
  }

  async function activateWorktree({ selector }) {
    if (demo) {
      return { activated: true, selector, demoMode: true };
    }
    const { result } = await runOrca(['worktree', 'activate', '--worktree', selector, '--json']);
    return result;
  }

  async function removeWorktree({ selector, force = false }) {
    if (demo) {
      const before = demoState.worktrees.length;
      demoState.worktrees = demoState.worktrees.filter(
        (w) => `id:${w.id}` !== selector && w.id !== selector && `path:${w.path}` !== selector && `branch:${w.branch}` !== selector
      );
      demoState.agents = demoState.agents.filter(
        (a) => `id:${a.worktreeId}` !== selector && a.worktreeId !== selector
      );
      return { removed: demoState.worktrees.length < before, selector, demoMode: true };
    }
    const args = ['worktree', 'rm', '--worktree', selector];
    if (force) args.push('--force');
    args.push('--json');
    const { result } = await runOrca(args, { timeoutMs: 30000 });
    return result;
  }

  async function listInstalledAgents() {
    if (demo) return demoState.installedAgents;
    const { result } = await runOrca(['agent', 'installed', '--json']);
    return Array.isArray(result) ? result : result?.agents || [];
  }

  async function listAgentModels({ agent, worktree } = {}) {
    if (demo) {
      return {
        agent,
        origin: 'demo',
        models: demoState.modelsByAgent[agent] || [],
      };
    }
    const args = ['agent', 'models', '--agent', agent];
    if (worktree) args.push('--worktree', worktree);
    args.push('--json');
    const { result } = await runOrca(args, { timeoutMs: 45000 });
    return result;
  }

  async function listRunningAgents() {
    if (demo) return demoState.agents;
    const { result } = await runOrca(['agent', 'list', '--json']);
    return Array.isArray(result) ? result : result?.agents || [];
  }

  async function launchAgent({ agent, worktree, model, effort, surface, prompt, focus = false }) {
    if (demo) {
      const wt =
        demoState.worktrees.find(
          (w) => w.id === worktree || `id:${w.id}` === worktree || `path:${w.path}` === worktree
        ) || demoState.worktrees[0];
      const sessId = `demo-sess-${Date.now().toString(36)}`;
      const created = {
        id: `orca_session_id:${sessId}`,
        sessionId: sessId,
        agent,
        model: model || 'default',
        surface: surface || 'chat',
        state: prompt ? 'working' : 'done',
        worktreeId: wt?.id || '',
        worktreeName: wt?.name || 'workspace',
        branch: wt?.branch || 'main',
        title: `Phiên ${agent}`,
        messages: prompt
          ? [
              { role: 'user', text: prompt },
              { role: 'assistant', text: `[Chế độ demo] Đã khởi chạy ${agent} với yêu cầu của bạn.` },
            ]
          : [],
      };
      demoState.agents.unshift(created);
      return created;
    }
    const args = ['agent', 'launch', '--agent', agent];
    if (worktree) args.push('--worktree', worktree);
    if (model) {
      args.push('--model', model);
      if (effort) args.push('--effort', effort);
    }
    if (surface === 'chat' || surface === 'terminal') {
      args.push('--surface', surface);
    }
    if (prompt) args.push('--prompt', prompt);
    if (focus) args.push('--focus');
    args.push('--json');
    const { result } = await runOrca(args, { timeoutMs: 30000 });
    return result;
  }

  async function readAgent({ id, limit = 20 }) {
    if (demo) {
      const target = demoState.agents.find((a) => a.id === id || a.sessionId === id);
      if (!target) {
        throw new Error('Không tìm thấy phiên agent trong chế độ demo.');
      }
      return {
        id: target.id,
        agent: target.agent,
        state: target.state,
        messages: target.messages.slice(-Math.max(1, Number(limit) || 20)),
      };
    }
    const { result } = await runOrca(['agent', 'read', id, '--limit', String(limit), '--json']);
    return result;
  }

  async function sendAgent({ id, text }) {
    if (demo) {
      const target = demoState.agents.find((a) => a.id === id || a.sessionId === id);
      if (!target) {
        throw new Error('Không tìm thấy phiên agent trong chế độ demo.');
      }
      target.messages.push({ role: 'user', text });
      target.messages.push({
        role: 'assistant',
        text: `[Chế độ demo] ${target.agent} đã tiếp nhận chỉ thị: "${text}"`,
      });
      target.state = 'done';
      return { sent: true, id: target.id, state: target.state };
    }
    const { result } = await runOrca(['agent', 'send', id, text, '--json']);
    return result;
  }

  async function listAccounts({ agent } = {}) {
    if (demo) {
      if (agent) return { [agent]: demoState.accounts[agent] || [] };
      return demoState.accounts;
    }
    const args = ['account', 'list'];
    if (agent) args.push('--agent', agent);
    args.push('--json');
    const { result } = await runOrca(args);
    return result;
  }

  async function selectAccount({ agent, account }) {
    if (demo) {
      const list = demoState.accounts[agent] || [];
      let matched = false;
      for (const acc of list) {
        acc.active = acc.id === account || acc.email === account || acc.label === account;
        if (acc.active) matched = true;
      }
      return { selected: matched, agent, account, demoMode: true };
    }
    const { result } = await runOrca([
      'account',
      'select',
      '--agent',
      agent,
      '--account',
      account,
      '--json',
    ]);
    return result;
  }

  async function listTerminals({ worktree } = {}) {
    if (demo) {
      return demoState.worktrees
        .filter((w) => !worktree || `id:${w.id}` === worktree || w.id === worktree)
        .flatMap((w) =>
          Array.from({ length: w.terminalCount || 0 }, (_, idx) => ({
            handle: `term_${w.id}_${idx + 1}`,
            worktreeId: w.id,
            worktreeName: w.name,
            title: idx === 0 ? 'Agent' : `Shell ${idx + 1}`,
          }))
        );
    }
    const args = ['terminal', 'list'];
    if (worktree) args.push('--worktree', worktree);
    args.push('--json');
    const { result } = await runOrca(args);
    return Array.isArray(result) ? result : result?.terminals || [];
  }

  async function closeWorktreeTerminals({ selector }) {
    if (demo) {
      const wt = demoState.worktrees.find(
        (w) => `id:${w.id}` === selector || w.id === selector || `path:${w.path}` === selector
      );
      if (wt) wt.terminalCount = 0;
      return { closed: true, selector, demoMode: true };
    }
    const { result } = await runOrca([
      'terminal',
      'close',
      '--worktree',
      selector,
      '--all',
      '--json',
    ]);
    return result;
  }

  async function listPorts() {
    if (demo) return demoState.ports;
    const { result } = await runOrca(['ports', '--all', '--json']);
    return Array.isArray(result) ? result : result?.ports || [];
  }

  async function openChangedFiles({ worktree }) {
    if (demo) {
      return { opened: true, worktree, demoMode: true };
    }
    const { result } = await runOrca([
      'file',
      'open-changed',
      '--mode',
      'both',
      '--worktree',
      worktree,
      '--json',
    ]);
    return result;
  }

  async function cleanupPreview() {
    if (demo) {
      const candidates = demoState.worktrees
        .filter((w) => w.status === 'done')
        .map((w) => ({
          worktreeId: w.id,
          name: w.name,
          branch: w.branch,
          action: 'remove',
          reason: 'Đã hoàn thành và không còn thay đổi chưa commit (demo)',
        }));
      return { candidates, demoMode: true };
    }
    const { result } = await runOrca(['workspace', 'cleanup', 'preview', '--json']);
    return result;
  }

  async function cleanupRun() {
    if (demo) {
      const toRemove = demoState.worktrees.filter((w) => w.status === 'done').map((w) => w.id);
      demoState.worktrees = demoState.worktrees.filter((w) => w.status !== 'done');
      demoState.agents = demoState.agents.filter((a) => !toRemove.includes(a.worktreeId));
      return { removedCount: toRemove.length, removedIds: toRemove, demoMode: true };
    }
    const { result } = await runOrca(['workspace', 'cleanup', 'run', '--json'], { timeoutMs: 30000 });
    return result;
  }

  async function cleanupReport() {
    if (demo) {
      return { lastRuns: [], demoMode: true };
    }
    const { result } = await runOrca(['workspace', 'cleanup', 'report', '--json']);
    return result;
  }

  async function listMcp() {
    if (demo) return demoState.mcpServers;
    const { result } = await runOrca(['mcp', 'list', '--json']);
    return Array.isArray(result) ? result : result?.servers || [];
  }

  return {
    isDemo: Boolean(demo),
    getResolution,
    setCustomCliPath,
    runOrca,
    detectOrca,
    openOrca,
    listRepos,
    addRepo,
    listWorktrees,
    psWorktrees,
    createWorktree,
    activateWorktree,
    removeWorktree,
    listInstalledAgents,
    listAgentModels,
    listRunningAgents,
    launchAgent,
    readAgent,
    sendAgent,
    listAccounts,
    selectAccount,
    listTerminals,
    closeWorktreeTerminals,
    listPorts,
    openChangedFiles,
    cleanupPreview,
    cleanupRun,
    cleanupReport,
    listMcp,
  };
}
