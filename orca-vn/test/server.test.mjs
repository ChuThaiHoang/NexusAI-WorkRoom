import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOrcaVnServer } from '../server.mjs';

function rawHttp({ port, method = 'GET', path = '/', headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // non-json
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('server enforces Host check, POST JSON requirement, and LAN PIN protection', async (t) => {
  const cfgDir = mkdtempSync(join(tmpdir(), 'orcavn-srv-lan-'));
  t.after(() => rmSync(cfgDir, { recursive: true, force: true }));

  const app = createOrcaVnServer({
    port: 0,
    lan: true,
    pin: '654321',
    demo: true,
    configDir: cfgDir,
  });
  const info = await app.start();
  t.after(() => app.stop());

  // 1. Reject evil Host header (DNS-rebinding defense)
  const badHost = await rawHttp({
    port: info.port,
    path: '/api/health',
    headers: { Host: 'evil.attacker.com:4789' },
  });
  assert.equal(badHost.status, 403);

  // 2. Reject non-JSON POST
  const badCt = await rawHttp({
    port: info.port,
    method: 'POST',
    path: '/api/auth/verify',
    headers: {
      Host: `127.0.0.1:${info.port}`,
      'Content-Type': 'text/plain',
    },
    body: '{"pin":"654321"}',
  });
  assert.equal(badCt.status, 403);

  // 3. Reject missing/wrong PIN on protected endpoints
  const noPin = await rawHttp({
    port: info.port,
    path: '/api/overview',
    headers: { Host: `127.0.0.1:${info.port}` },
  });
  assert.equal(noPin.status, 401);

  const wrongPin = await rawHttp({
    port: info.port,
    path: '/api/overview',
    headers: {
      Host: `127.0.0.1:${info.port}`,
      'X-OrcaVN-Pin': '000000',
    },
  });
  assert.equal(wrongPin.status, 401);

  // 4. Allow right PIN
  const okOverview = await rawHttp({
    port: info.port,
    path: '/api/overview',
    headers: {
      Host: `127.0.0.1:${info.port}`,
      'X-OrcaVN-Pin': '654321',
    },
  });
  assert.equal(okOverview.status, 200);
  assert.equal(okOverview.json.demoMode, true);
});

test('server redacts provider API keys, preserves existing key on update, and runs end-to-end demo & setup flows', async (t) => {
  const cfgDir = mkdtempSync(join(tmpdir(), 'orcavn-srv-cfg-'));
  const repoDir = mkdtempSync(join(tmpdir(), 'orcavn-srv-repo-'));
  t.after(() => {
    rmSync(cfgDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  });

  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
  writeFileSync(join(repoDir, '.gitignore'), 'node_modules/\n.env\n', 'utf8');
  writeFileSync(join(repoDir, 'package.json'), '{"name":"demo"}\n', 'utf8');
  writeFileSync(join(repoDir, '.env'), 'KEY=abc\n', 'utf8');
  mkdirSync(join(repoDir, 'node_modules', 'dep'), { recursive: true });
  writeFileSync(join(repoDir, 'node_modules', 'dep', 'a.js'), '1234', 'utf8');

  const app = createOrcaVnServer({
    port: 0,
    demo: true,
    configDir: cfgDir,
    repoRoot: repoDir,
  });
  const info = await app.start();
  t.after(() => app.stop());

  const hostHdr = `127.0.0.1:${info.port}`;
  const jsonPost = (path, data) =>
    rawHttp({
      port: info.port,
      method: 'POST',
      path,
      headers: { Host: hostHdr, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });

  // Add provider with secret key -> verify redacted on response & GET /api/models
  const addProv = await jsonPost('/api/providers', {
    id: 'openrouter',
    name: 'OpenRouter',
    kind: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: 'sk-or-secret-9876',
    defaultModel: 'openai/gpt-4o-mini',
  });
  assert.equal(addProv.status, 200);
  assert.equal(addProv.json.provider.hasApiKey, true);
  assert.equal(addProv.json.provider.apiKeyPreview, '••••9876');
  assert.equal('apiKey' in addProv.json.provider, false);

  // Update provider without apiKey -> must keep original key
  const updProv = await jsonPost('/api/providers', {
    id: 'openrouter',
    name: 'OpenRouter Updated',
    kind: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: '',
    defaultModel: 'anthropic/claude-sonnet-4',
  });
  assert.equal(updProv.status, 200);
  assert.equal(updProv.json.provider.apiKeyPreview, '••••9876');

  const modelsRes = await rawHttp({ port: info.port, path: '/api/models', headers: { Host: hostHdr } });
  assert.equal(modelsRes.status, 200);
  assert.equal(modelsRes.text.includes('sk-or-secret-9876'), false);

  // Presets & Demo worktree/agent flow
  const wtRes = await jsonPost('/api/worktrees/create', {
    repo: 'id:repo-demo-nexus',
    name: 'e2e-flow',
    agent: 'claude',
    prompt: 'Fix header',
  });
  assert.equal(wtRes.status, 200);
  const wtId = wtRes.json.result.worktree.id;

  const ovRes = await rawHttp({ port: info.port, path: '/api/overview', headers: { Host: hostHdr } });
  const agentRow = ovRes.json.runningAgents.find((a) => a.worktreeId === wtId);
  assert.ok(agentRow);

  const sendRes = await jsonPost('/api/agents/send', { id: agentRow.id, text: 'Kiểm tra thêm mobile' });
  assert.equal(sendRes.status, 200);

  const readRes = await rawHttp({
    port: info.port,
    path: `/api/agents/read?id=${encodeURIComponent(agentRow.id)}&limit=5`,
    headers: { Host: hostHdr },
  });
  assert.equal(readRes.status, 200);
  assert.ok(readRes.json.data.messages.some((m) => m.text.includes('Kiểm tra thêm mobile')));

  // Close terminals & confirm guards on destructive routes
  const closeRes = await jsonPost('/api/resources/close-terminals', { selector: `id:${wtId}` });
  assert.equal(closeRes.status, 200);

  const rmUnconfirmed = await jsonPost('/api/worktrees/remove', { selector: `id:${wtId}` });
  assert.equal(rmUnconfirmed.status, 400);

  const rmConfirmed = await jsonPost('/api/worktrees/remove', { selector: `id:${wtId}`, confirm: true });
  assert.equal(rmConfirmed.status, 200);

  const cleanPreview = await rawHttp({
    port: info.port,
    path: '/api/resources/cleanup-preview',
    headers: { Host: hostHdr },
  });
  assert.equal(cleanPreview.status, 200);

  const cleanUnconfirmed = await jsonPost('/api/resources/cleanup-run', {});
  assert.equal(cleanUnconfirmed.status, 400);

  // Real project setup flow on temp git repo
  const analyzeRes = await jsonPost('/api/setup/analyze', { projectPath: repoDir, targetOs: 'win32' });
  assert.equal(analyzeRes.status, 200);
  assert.equal(analyzeRes.json.analysis.isGitRepo, true);

  const valRes = await jsonPost('/api/setup/validate', {
    projectPath: repoDir,
    yamlText: analyzeRes.json.analysis.recommendations.lite.yamlText,
    includeText: analyzeRes.json.analysis.recommendations.lite.includeText,
  });
  assert.equal(valRes.status, 200);
  assert.equal(valRes.json.validation.valid, true);

  const applyRes = await jsonPost('/api/setup/apply', {
    projectPath: repoDir,
    yamlText: analyzeRes.json.analysis.recommendations.lite.yamlText,
    includeText: analyzeRes.json.analysis.recommendations.lite.includeText,
    createBackup: true,
  });
  assert.equal(applyRes.status, 200);
  assert.equal(applyRes.json.writtenFiles.length, 2);
});
