import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getSystemMemory, measureWorktreeDisk } from '../lib/resource-monitor.mjs';

test('getSystemMemory returns positive RAM metrics and app RSS', () => {
  const mem = getSystemMemory();
  assert.ok(mem.totalBytes > 0);
  assert.ok(mem.freeBytes >= 0);
  assert.ok(mem.appRssBytes > 0);
});

test('measureWorktreeDisk does not double-count symlinked shared directories and reports saved bytes', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'orcavn-disk-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));

  const sharedSource = join(base, 'shared_node_modules');
  mkdirSync(join(sharedSource, 'lib'), { recursive: true });
  writeFileSync(join(sharedSource, 'lib', 'bundle.js'), Buffer.alloc(50_000, 1));

  const worktreeDir = join(base, 'worktree-1');
  mkdirSync(join(worktreeDir, 'src'), { recursive: true });
  writeFileSync(join(worktreeDir, 'src', 'app.js'), Buffer.alloc(1200, 2));

  symlinkSync(sharedSource, join(worktreeDir, 'node_modules'), 'dir');

  const scan = await measureWorktreeDisk(worktreeDir);
  assert.equal(scan.exists, true);
  assert.equal(scan.ownBytes, 1200);
  assert.equal(scan.fileCount, 1);
  assert.equal(scan.sharedLinks.length, 1);
  assert.equal(scan.sharedLinks[0].name, 'node_modules');
  assert.equal(scan.totalSavedBytes, 50_000);
});
