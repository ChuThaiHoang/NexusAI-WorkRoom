import { lstat, readdir, realpath } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';
import { join } from 'node:path';

export function getSystemMemory() {
  const totalBytes = totalmem();
  const freeBytes = freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const freePercent = totalBytes > 0 ? Math.round((freeBytes / totalBytes) * 100) : 0;
  const mem = process.memoryUsage();
  return {
    totalBytes,
    freeBytes,
    usedBytes,
    freePercent,
    appRssBytes: mem.rss,
    appHeapBytes: mem.heapUsed,
  };
}

async function measureDirectoryBytesBounded(rootDir, maxEntries = 15000, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  const stack = [rootDir];
  let bytes = 0;
  let entries = 0;
  let truncated = false;

  while (stack.length > 0) {
    if (entries >= maxEntries || Date.now() > deadline) {
      truncated = true;
      break;
    }
    const dir = stack.pop();
    let list;
    try {
      list = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const dirent of list) {
      entries += 1;
      if (entries >= maxEntries || Date.now() > deadline) {
        truncated = true;
        break;
      }
      const fullPath = join(dir, dirent.name);
      if (dirent.isSymbolicLink()) {
        // Never follow nested symlinks to avoid cycles or double-counting
        continue;
      }
      if (dirent.isDirectory()) {
        stack.push(fullPath);
      } else {
        try {
          const st = await lstat(fullPath);
          if (st.isFile()) {
            bytes += st.size;
          }
        } catch {
          // ignore transient files
        }
      }
    }
  }
  return { bytes, truncated };
}

export async function measureWorktreeDisk(
  worktreePath,
  { maxEntries = 20000, timeoutMs = 4000, sharedTargetCache = new Map() } = {}
) {
  if (typeof worktreePath !== 'string' || !worktreePath.trim() || !existsSync(worktreePath)) {
    return {
      path: worktreePath || '',
      exists: false,
      ownBytes: 0,
      fileCount: 0,
      truncated: false,
      sharedLinks: [],
      totalSavedBytes: 0,
    };
  }

  const deadline = Date.now() + timeoutMs;
  const stack = [worktreePath];
  let ownBytes = 0;
  let fileCount = 0;
  let scannedEntries = 0;
  let truncated = false;
  const sharedLinks = [];
  let totalSavedBytes = 0;

  while (stack.length > 0) {
    if (scannedEntries >= maxEntries || Date.now() > deadline) {
      truncated = true;
      break;
    }
    const currentDir = stack.pop();
    let entries;
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const dirent of entries) {
      scannedEntries += 1;
      if (scannedEntries >= maxEntries || Date.now() > deadline) {
        truncated = true;
        break;
      }
      const fullPath = join(currentDir, dirent.name);
      let st;
      try {
        st = await lstat(fullPath);
      } catch {
        continue;
      }

      if (st.isSymbolicLink() || dirent.isSymbolicLink()) {
        let resolvedTarget = '';
        let targetIsDir = false;
        try {
          resolvedTarget = await realpath(fullPath);
          const targetStat = await lstat(resolvedTarget);
          targetIsDir = targetStat.isDirectory();
        } catch {
          // broken symlink
          resolvedTarget = '';
        }

        if (resolvedTarget && targetIsDir) {
          let savedBytes = 0;
          if (sharedTargetCache.has(resolvedTarget)) {
            savedBytes = sharedTargetCache.get(resolvedTarget);
          } else {
            const remainingMs = Math.max(300, Math.min(1500, deadline - Date.now()));
            const measured = await measureDirectoryBytesBounded(resolvedTarget, 12000, remainingMs);
            savedBytes = measured.bytes;
            if (sharedTargetCache.size < 200) {
              sharedTargetCache.set(resolvedTarget, savedBytes);
            }
          }
          totalSavedBytes += savedBytes;
          sharedLinks.push({
            name: dirent.name,
            path: fullPath,
            target: resolvedTarget,
            savedBytes,
          });
        }
        // Crucial: NEVER push symlink/junction directory onto traversal stack and NEVER add target bytes to ownBytes
        continue;
      }

      if (st.isDirectory()) {
        stack.push(fullPath);
      } else if (st.isFile()) {
        ownBytes += st.size;
        fileCount += 1;
      }
    }
  }

  return {
    path: worktreePath,
    exists: true,
    ownBytes,
    fileCount,
    truncated,
    sharedLinks,
    totalSavedBytes,
  };
}
