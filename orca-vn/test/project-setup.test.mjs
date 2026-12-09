import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  analyzeProject,
  applyProjectSetup,
  validateOrcaConfig,
} from '../lib/project-setup.mjs';

function makeTempRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'orcavn-setup-test-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
  writeFileSync(join(dir, '.gitignore'), 'node_modules/\n.venv/\n.env\n.env.local\n', 'utf8');
  writeFileSync(join(dir, 'package.json'), '{"name":"demo-app"}\n', 'utf8');
  writeFileSync(join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');
  writeFileSync(join(dir, 'pyproject.toml'), '[project]\nname = "py-part"\n', 'utf8');
  writeFileSync(join(dir, '.env'), 'SECRET_TOKEN=123\n', 'utf8');
  writeFileSync(join(dir, '.env.example'), 'SECRET_TOKEN=\n', 'utf8');
  mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(join(dir, 'node_modules', 'pkg', 'index.js'), 'x'.repeat(2048), 'utf8');
  mkdirSync(join(dir, '.venv', 'bin'), { recursive: true });
  writeFileSync(join(dir, '.venv', 'bin', 'python'), 'py', 'utf8');
  execFileSync('git', ['add', '.gitignore', 'package.json', 'pnpm-lock.yaml', 'pyproject.toml', '.env.example'], {
    cwd: dir,
    stdio: 'ignore',
  });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

test('analyzeProject detects stacks, gitignored heavy dirs, .env files, and generates OS-specific lite/full YAML', async (t) => {
  const repoDir = makeTempRepo();
  t.after(() => rmSync(repoDir, { recursive: true, force: true }));

  const winAnalysis = await analyzeProject(repoDir, { targetOs: 'win32' });
  assert.equal(winAnalysis.isGitRepo, true);
  assert.equal(winAnalysis.nodeManager, 'pnpm');
  assert.ok(winAnalysis.stacks.includes('Node.js (pnpm)'));
  assert.ok(winAnalysis.stacks.some((s) => s.startsWith('Python')));

  const nm = winAnalysis.heavyDirs.find((d) => d.path === 'node_modules');
  assert.ok(nm);
  assert.equal(nm.gitignored, true);
  assert.equal(nm.recommended, true);
  assert.ok(nm.estimatedBytes >= 2048);

  const envReal = winAnalysis.envFiles.find((f) => f.path === '.env');
  const envSample = winAnalysis.envFiles.find((f) => f.path === '.env.example');
  assert.equal(envReal.recommended, true);
  assert.equal(envSample.recommended, false);

  assert.match(winAnalysis.recommendations.lite.yamlText, /if not exist node_modules pnpm install/);
  assert.match(winAnalysis.recommendations.lite.yamlText, /setupAgentStartupPolicy: start-immediately/);
  assert.match(winAnalysis.recommendations.lite.yamlText, /- node_modules/);
  assert.match(winAnalysis.recommendations.full.yamlText, /setupAgentStartupPolicy: wait-for-setup/);
  assert.match(winAnalysis.recommendations.full.yamlText, /defaultTabs:/);

  const posixAnalysis = await analyzeProject(repoDir, { targetOs: 'posix' });
  assert.match(posixAnalysis.recommendations.lite.yamlText, /\[ -d node_modules \] \|\| pnpm install/);
});

test('validateOrcaConfig enforces duplicate keys, invalid policy keys, path safety, globs, and warnings', async (t) => {
  const repoDir = makeTempRepo();
  t.after(() => rmSync(repoDir, { recursive: true, force: true }));

  writeFileSync(join(repoDir, 'tracked.txt'), 'hello', 'utf8');
  writeFileSync(join(repoDir, 'huge.bin'), Buffer.alloc(10 * 1024 * 1024 + 50));

  const badDup = await validateOrcaConfig({
    projectPath: repoDir,
    yamlText: 'setupAgentStartupPolicy: start-immediately\nsetupAgentStartupPolicy: wait-for-setup\n',
  });
  assert.equal(badDup.valid, false);
  assert.ok(badDup.errors.some((e) => e.includes('Trùng khóa')));

  const badPolicy = await validateOrcaConfig({
    projectPath: repoDir,
    yamlText: 'setupRunPolicy: auto\n',
  });
  assert.equal(badPolicy.valid, false);
  assert.ok(badPolicy.errors.some((e) => e.includes('setupRunPolicy')));

  const badInclude = await validateOrcaConfig({
    projectPath: repoDir,
    yamlText: 'worktree:\n  sharedDirectories:\n    - ../outside\n    - .git/hooks\n',
    includeText: '.env*\ntracked.txt\nhuge.bin\n',
  });
  assert.equal(badInclude.valid, false);
  assert.ok(badInclude.errors.some((e) => e.includes('path traversal')));
  assert.ok(badInclude.errors.some((e) => e.includes('.git')));
  assert.ok(badInclude.errors.some((e) => e.includes('ký tự đại diện')));
  assert.ok(badInclude.warnings.some((w) => w.includes('KHÔNG bị gitignore')));
  assert.ok(badInclude.warnings.some((w) => w.includes('10.0 MB')));
});

test('applyProjectSetup creates .bak backups before overwriting existing orca.yaml and .worktreeinclude', async (t) => {
  const repoDir = makeTempRepo();
  t.after(() => rmSync(repoDir, { recursive: true, force: true }));

  writeFileSync(join(repoDir, 'orca.yaml'), 'setupAgentStartupPolicy: wait-for-setup\n', 'utf8');
  writeFileSync(join(repoDir, '.worktreeinclude'), '.env\n', 'utf8');

  const res = await applyProjectSetup({
    projectPath: repoDir,
    yamlText: 'setupAgentStartupPolicy: start-immediately\nworktree:\n  sharedDirectories:\n    - node_modules\n',
    includeText: '.env\n',
    createBackup: true,
  });

  assert.equal(res.backups.length, 2);
  assert.ok(existsSync(join(repoDir, 'orca.yaml.bak')));
  assert.ok(existsSync(join(repoDir, '.worktreeinclude.bak')));
  assert.equal(readFileSync(join(repoDir, 'orca.yaml.bak'), 'utf8'), 'setupAgentStartupPolicy: wait-for-setup\n');
  assert.match(readFileSync(join(repoDir, 'orca.yaml'), 'utf8'), /start-immediately/);
});
