import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createOrcaBridge,
  parseJsonEnvelope,
  resolveOrcaCli,
  translateOrcaError,
} from '../lib/orca-bridge.mjs';

test('Linux binary resolution only checks orca-ide and never bare orca', () => {
  const existing = new Set(['/usr/bin/orca', '/home/u/.config/orca']);
  const res = resolveOrcaCli({
    platform: 'linux',
    env: { PATH: '/usr/bin:/usr/local/bin' },
    homeDir: '/home/u',
    existsFn: (p) => existing.has(p),
  });
  assert.equal(res.found, false);
  assert.equal(res.userDataExists, true);

  existing.add('/home/u/.local/bin/orca-ide');
  const resIde = resolveOrcaCli({
    platform: 'linux',
    env: { PATH: '/usr/bin' },
    homeDir: '/home/u',
    existsFn: (p) => existing.has(p),
  });
  assert.equal(resIde.found, true);
  assert.equal(resIde.path, '/home/u/.local/bin/orca-ide');
});

test('Windows and macOS resolution finds orca binary and supports customPath override', () => {
  const winExisting = new Set(['C:\\Users\\demo\\AppData\\Local\\Programs\\orca\\resources\\bin\\orca.cmd']);
  const resWin = resolveOrcaCli({
    platform: 'win32',
    env: {
      PATH: 'C:\\Windows\\System32',
      LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local',
      USERPROFILE: 'C:\\Users\\demo',
      APPDATA: 'C:\\Users\\demo\\AppData\\Roaming',
    },
    homeDir: 'C:\\Users\\demo',
    existsFn: (p) => winExisting.has(p),
  });
  assert.equal(resWin.found, true);
  assert.equal(resWin.source, 'windows_fallback');

  const resCustom = resolveOrcaCli({
    customPath: '/opt/custom/orca-ide',
    platform: 'linux',
    env: {},
    existsFn: (p) => p === '/opt/custom/orca-ide',
  });
  assert.equal(resCustom.found, true);
  assert.equal(resCustom.source, 'custom');
});

test('parseJsonEnvelope unwraps envelope and handles trailing log warnings', () => {
  const simple = parseJsonEnvelope('{"ok":true,"result":{"version":"1.4.2"}}');
  assert.equal(simple.result.version, '1.4.2');

  const noisy = parseJsonEnvelope('warning line\n{"ok":true,"result":[{"id":"wt-1"}]}\n');
  assert.equal(noisy.result[0].id, 'wt-1');
});

test('translateOrcaError turns runtime codes into actionable Vietnamese messages', () => {
  assert.match(translateOrcaError('runtime_unavailable'), /Mở Orca/);
  assert.match(translateOrcaError('spawn ENOENT', 'ENOENT'), /Register Orca CLI/);
  assert.match(translateOrcaError('ETIMEDOUT', 'ETIMEDOUT'), /chờ quá lâu/);
});

test('worktree create omits --effort when --model is empty and passes both when --model is set', async () => {
  const calls = [];
  const bridge = createOrcaBridge({
    customCliPath: '/fake/orca-ide',
    existsFn: (p) => p === '/fake/orca-ide',
    runner: async (_cliPath, args) => {
      calls.push(args);
      return { stdout: JSON.stringify({ ok: true, result: { worktree: { id: 'wt-1' } } }), stderr: '' };
    },
  });

  await bridge.createWorktree({
    repo: 'id:r1',
    name: 'task-a',
    agent: 'claude',
    model: '',
    effort: 'high',
    surface: 'chat',
    prompt: 'Fix bug',
  });

  assert.equal(calls[0].includes('--effort'), false);
  assert.equal(calls[0].includes('--model'), false);
  assert.ok(calls[0].includes('--json'));

  await bridge.createWorktree({
    repo: 'id:r1',
    name: 'task-b',
    agent: 'codex',
    model: 'gpt-5-codex',
    effort: 'high',
    surface: 'terminal',
    prompt: 'Refactor',
  });

  assert.ok(calls[1].includes('--model'));
  assert.ok(calls[1].includes('gpt-5-codex'));
  assert.ok(calls[1].includes('--effort'));
  assert.ok(calls[1].includes('high'));
});

test('demo mode supports end-to-end worktree, agent read/send, close terminals, and cleanup', async () => {
  const bridge = createOrcaBridge({ demo: true, defaultRepoPath: '/tmp/demo-repo' });
  const status = await bridge.detectOrca();
  assert.equal(status.demoMode, true);
  assert.equal(status.state, 'connected');

  const created = await bridge.createWorktree({
    repo: 'id:repo-demo-nexus',
    name: 'demo-task',
    agent: 'claude',
    prompt: 'Test prompt',
  });
  assert.equal(created.worktree.name, 'demo-task');

  const agents = await bridge.listRunningAgents();
  const demoAgent = agents.find((a) => a.worktreeName === 'demo-task');
  assert.ok(demoAgent);

  await bridge.sendAgent({ id: demoAgent.id, text: 'Tiếp tục bước 2' });
  const readBack = await bridge.readAgent({ id: demoAgent.id, limit: 10 });
  assert.ok(readBack.messages.some((m) => m.text.includes('Tiếp tục bước 2')));

  await bridge.closeWorktreeTerminals({ selector: `id:${created.worktree.id}` });
  const wts = await bridge.psWorktrees();
  const updatedWt = wts.find((w) => w.id === created.worktree.id);
  assert.equal(updatedWt.terminalCount, 0);

  const preview = await bridge.cleanupPreview();
  assert.ok(Array.isArray(preview.candidates));
  const cleanRes = await bridge.cleanupRun();
  assert.ok(cleanRes.removedCount >= 1);
});
