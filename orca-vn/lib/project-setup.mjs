import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const MAX_ORCA_YAML_BYTES = 262_144; // 256 KiB & UTF-16 code units
const MAX_FIELD_BYTES = 65_536; // 64 KiB & UTF-16 code units
const MAX_SHARED_DIRS = 100;
const MAX_INCLUDE_ENTRIES = 1_000;
const LARGE_INCLUDE_FILE_WARN_BYTES = 10 * 1024 * 1024; // 10 MB warning threshold

const HEAVY_DIR_CANDIDATES = [
  'node_modules',
  '.venv',
  'venv',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  '.parcel-cache',
  'vendor',
  '.gradle',
  'target',
  'dist',
  'build',
];

const EXAMPLE_ENV_NAMES = new Set([
  '.env.example',
  '.env.sample',
  '.env.template',
  '.env.dist',
]);

export function normalizeRelativePath(raw) {
  if (typeof raw !== 'string') return '';
  let out = raw.trim().replace(/\\/g, '/');
  while (out.startsWith('./')) {
    out = out.slice(2);
  }
  while (out.endsWith('/') && out.length > 1) {
    out = out.slice(0, -1);
  }
  if (out === '/') return '';
  return out;
}

export function validateRelativePath(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, normalized: '', error: 'Đường dẫn trống.' };
  }
  const trimmed = raw.trim();
  if (trimmed.includes('\0')) {
    return { ok: false, normalized: '', error: 'Chứa ký tự null không hợp lệ.' };
  }
  if (/^[A-Za-z]:/.test(trimmed)) {
    return { ok: false, normalized: '', error: 'Không được dùng đường dẫn ổ đĩa tuyệt đối (ví dụ C:\\...).' };
  }
  const sl = trimmed.replace(/\\/g, '/');
  if (sl.startsWith('/')) {
    return { ok: false, normalized: '', error: 'Phải là đường dẫn tương đối tính từ gốc dự án (không bắt đầu bằng /).' };
  }
  const normalized = normalizeRelativePath(sl);
  if (!normalized) {
    return { ok: false, normalized: '', error: 'Đường dẫn rỗng sau khi chuẩn hóa.' };
  }
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (!seg) {
      return { ok: false, normalized, error: 'Đường dẫn chứa dấu // thừa.' };
    }
    if (seg === '.' || seg === '..') {
      return { ok: false, normalized, error: 'Không được chứa "." hoặc ".." (path traversal).' };
    }
    if (seg === '.git') {
      return { ok: false, normalized, error: 'Không được trỏ vào thư mục .git.' };
    }
  }
  return { ok: true, normalized, error: null };
}

async function runGit(cwd, args) {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      timeout: 3000,
      windowsHide: true,
    });
    return { ok: true, stdout: String(stdout || '').trim() };
  } catch (err) {
    return { ok: false, stdout: '', error: err instanceof Error ? err.message : String(err) };
  }
}

async function checkGitIgnored(cwd, relPath) {
  const res = await runGit(cwd, ['check-ignore', '-q', '--', relPath]);
  return res.ok;
}

async function estimateDirBytesFast(rootDir, maxEntries = 8000, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  const stack = [rootDir];
  let bytes = 0;
  let count = 0;
  let truncated = false;

  while (stack.length > 0) {
    if (count >= maxEntries || Date.now() > deadline) {
      truncated = true;
      break;
    }
    const dir = stack.pop();
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const dirent of entries) {
      count += 1;
      if (count >= maxEntries || Date.now() > deadline) {
        truncated = true;
        break;
      }
      if (dirent.isSymbolicLink()) continue;
      const full = join(dir, dirent.name);
      if (dirent.isDirectory()) {
        stack.push(full);
      } else {
        try {
          const st = await lstat(full);
          if (st.isFile()) bytes += st.size;
        } catch {
          // ignore
        }
      }
    }
  }
  return { bytes, truncated };
}

function detectStacks(projectPath) {
  const stacks = [];
  let nodeManager = '';

  if (existsSync(join(projectPath, 'package.json'))) {
    if (existsSync(join(projectPath, 'pnpm-lock.yaml'))) {
      nodeManager = 'pnpm';
    } else if (existsSync(join(projectPath, 'yarn.lock'))) {
      nodeManager = 'yarn';
    } else if (existsSync(join(projectPath, 'bun.lockb')) || existsSync(join(projectPath, 'bun.lock'))) {
      nodeManager = 'bun';
    } else {
      nodeManager = 'npm';
    }
    stacks.push(`Node.js (${nodeManager})`);
  }

  let pythonManager = '';
  if (
    existsSync(join(projectPath, 'pyproject.toml')) ||
    existsSync(join(projectPath, 'requirements.txt'))
  ) {
    if (existsSync(join(projectPath, 'uv.lock'))) {
      pythonManager = 'uv';
    } else if (existsSync(join(projectPath, 'poetry.lock'))) {
      pythonManager = 'poetry';
    } else {
      pythonManager = 'pip';
    }
    stacks.push(`Python (${pythonManager})`);
  }

  if (existsSync(join(projectPath, 'Cargo.toml'))) {
    stacks.push('Rust (cargo)');
  }
  if (existsSync(join(projectPath, 'go.mod'))) {
    stacks.push('Go');
  }

  return { stacks, nodeManager, pythonManager };
}

function buildRecommendedSetupScript({ nodeManager, pythonManager, targetOs, mode }) {
  const isWin = targetOs === 'win32';
  const lines = [];

  if (nodeManager) {
    const installCmd =
      nodeManager === 'pnpm'
        ? 'pnpm install'
        : nodeManager === 'yarn'
          ? 'yarn install'
          : nodeManager === 'bun'
            ? 'bun install'
            : 'npm install';

    if (mode === 'lite') {
      lines.push(
        isWin
          ? `if not exist node_modules ${installCmd}`
          : `[ -d node_modules ] || ${installCmd}`
      );
    } else {
      lines.push(installCmd);
    }
  }

  if (pythonManager) {
    const hasRequirements = !pythonManager || pythonManager === 'pip';
    const pyCmd =
      pythonManager === 'uv'
        ? 'uv sync'
        : pythonManager === 'poetry'
          ? 'poetry install'
          : hasRequirements
            ? 'pip install -r requirements.txt'
            : '';
    if (pyCmd) {
      if (mode === 'lite') {
        lines.push(
          isWin
            ? `if not exist .venv echo Chua co .venv - hay chay ${pyCmd}`
            : `[ -d .venv ] || [ -d venv ] || ${pyCmd}`
        );
      } else {
        lines.push(pyCmd);
      }
    }
  }

  return lines.join('\n').trim();
}

export function generateOrcaYaml({
  setupScript = '',
  archiveScript = '',
  setupAgentStartupPolicy = 'start-immediately',
  sharedDirectories = [],
  defaultTabs = [],
} = {}) {
  const lines = [];
  const cleanSetup = String(setupScript || '').trim();
  const cleanArchive = String(archiveScript || '').trim();

  if (cleanSetup || cleanArchive) {
    lines.push('scripts:');
    if (cleanSetup) {
      lines.push('  setup: |');
      for (const line of cleanSetup.split(/\r?\n/)) {
        lines.push(`    ${line}`);
      }
    }
    if (cleanArchive) {
      lines.push('  archive: |');
      for (const line of cleanArchive.split(/\r?\n/)) {
        lines.push(`    ${line}`);
      }
    }
  }

  if (setupAgentStartupPolicy === 'wait-for-setup' || setupAgentStartupPolicy === 'start-immediately') {
    lines.push(`setupAgentStartupPolicy: ${setupAgentStartupPolicy}`);
  }

  if (Array.isArray(defaultTabs) && defaultTabs.length > 0) {
    lines.push('defaultTabs:');
    for (const tab of defaultTabs) {
      if (!tab || typeof tab !== 'object') continue;
      const title = String(tab.title || '').trim();
      const command = String(tab.command || '').trim();
      const color = String(tab.color || '').trim();
      if (!title && !command && !color) continue;
      let started = false;
      if (title) {
        lines.push(`  - title: ${JSON.stringify(title)}`);
        started = true;
      }
      if (command) {
        lines.push(`${started ? '    ' : '  - '}command: ${JSON.stringify(command)}`);
        started = true;
      }
      if (color) {
        lines.push(`${started ? '    ' : '  - '}color: ${JSON.stringify(color)}`);
      }
    }
  }

  const normalizedShared = [
    ...new Set(
      (sharedDirectories || [])
        .map((d) => validateRelativePath(d))
        .filter((v) => v.ok)
        .map((v) => v.normalized)
    ),
  ];

  if (normalizedShared.length > 0) {
    lines.push('worktree:');
    lines.push('  sharedDirectories:');
    for (const dir of normalizedShared) {
      lines.push(`    - ${dir}`);
    }
  }

  return (lines.length ? lines.join('\n') : '# Cấu hình Orca tối ưu tự động') + '\n';
}

export function generateWorktreeInclude(entries = []) {
  const clean = [
    ...new Set(
      (entries || [])
        .map((e) => validateRelativePath(e))
        .filter((v) => v.ok)
        .map((v) => v.normalized)
    ),
  ];
  const header = [
    '# Các file cấu hình nhỏ được copy riêng sang mỗi worktree mới',
    '# Tuyệt đối KHÔNG đưa node_modules hay .venv vào đây (hãy chia sẻ qua orca.yaml)',
  ];
  return [...header, ...clean].join('\n') + '\n';
}

export async function analyzeProject(projectPath, { targetOs = process.platform } = {}) {
  const absPath = resolve(String(projectPath || '').trim());
  if (!existsSync(absPath)) {
    throw new Error(`Thư mục không tồn tại: ${absPath}`);
  }
  const st = statSync(absPath);
  if (!st.isDirectory()) {
    throw new Error(`Đường dẫn không phải là thư mục: ${absPath}`);
  }

  const gitCheck = await runGit(absPath, ['rev-parse', '--is-inside-work-tree']);
  const isGitRepo = gitCheck.ok && gitCheck.stdout === 'true';

  let currentBranch = '';
  let defaultBaseRef = '';
  if (isGitRepo) {
    const br = await runGit(absPath, ['symbolic-ref', '--short', 'HEAD']);
    if (br.ok) currentBranch = br.stdout;
    const remoteHead = await runGit(absPath, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
    if (remoteHead.ok && remoteHead.stdout) {
      defaultBaseRef = remoteHead.stdout;
    } else {
      const hasMain = await runGit(absPath, ['rev-parse', '--verify', 'main']);
      defaultBaseRef = hasMain.ok ? 'main' : currentBranch || 'master';
    }
  }

  const { stacks, nodeManager, pythonManager } = detectStacks(absPath);

  const rootEntries = await readdir(absPath, { withFileTypes: true });
  const envFiles = [];
  for (const dirent of rootEntries) {
    if (!dirent.name.startsWith('.env')) continue;
    if (dirent.isDirectory()) continue;
    const full = join(absPath, dirent.name);
    let sizeBytes = 0;
    try {
      const fst = await lstat(full);
      sizeBytes = fst.size;
    } catch {
      sizeBytes = 0;
    }
    const gitignored = isGitRepo ? await checkGitIgnored(absPath, dirent.name) : false;
    const isExample = EXAMPLE_ENV_NAMES.has(dirent.name.toLowerCase());
    envFiles.push({
      path: dirent.name,
      sizeBytes,
      gitignored,
      isExample,
      recommended: !isExample && gitignored,
    });
  }

  const heavyDirs = [];
  for (const dirName of HEAVY_DIR_CANDIDATES) {
    const full = join(absPath, dirName);
    if (!existsSync(full)) continue;
    let fst;
    try {
      fst = await lstat(full);
    } catch {
      continue;
    }
    if (!fst.isDirectory() && !fst.isSymbolicLink()) continue;
    const gitignored = isGitRepo ? await checkGitIgnored(absPath, dirName) : false;
    const est = fst.isSymbolicLink()
      ? { bytes: 0, truncated: false }
      : await estimateDirBytesFast(full, 6000, 900);
    heavyDirs.push({
      path: dirName,
      gitignored,
      estimatedBytes: est.bytes,
      truncated: est.truncated,
      recommended: gitignored,
    });
  }

  const existingOrcaYamlPath = join(absPath, 'orca.yaml');
  const existingIncludePath = join(absPath, '.worktreeinclude');
  const existingOrcaYaml = existsSync(existingOrcaYamlPath)
    ? readFileSync(existingOrcaYamlPath, 'utf8')
    : '';
  const existingWorktreeInclude = existsSync(existingIncludePath)
    ? readFileSync(existingIncludePath, 'utf8')
    : '';

  const recommendedSharedDirs = heavyDirs.filter((d) => d.recommended).map((d) => d.path);
  const recommendedIncludeFiles = envFiles.filter((f) => f.recommended).map((f) => f.path);

  const liteYaml = generateOrcaYaml({
    setupScript: buildRecommendedSetupScript({
      nodeManager,
      pythonManager,
      targetOs,
      mode: 'lite',
    }),
    setupAgentStartupPolicy: 'start-immediately',
    sharedDirectories: recommendedSharedDirs,
    defaultTabs: [],
  });

  const fullYaml = generateOrcaYaml({
    setupScript: buildRecommendedSetupScript({
      nodeManager,
      pythonManager,
      targetOs,
      mode: 'full',
    }),
    setupAgentStartupPolicy: 'wait-for-setup',
    sharedDirectories: recommendedSharedDirs,
    defaultTabs: [
      { title: 'Agent' },
      { title: 'Git status', command: 'git status --short' },
    ],
  });

  const recommendedInclude = generateWorktreeInclude(recommendedIncludeFiles);

  return {
    projectPath: absPath,
    projectName: absPath.split(/[\\/]/).filter(Boolean).pop() || absPath,
    isGitRepo,
    currentBranch,
    defaultBaseRef,
    stacks,
    nodeManager,
    pythonManager,
    targetOs,
    envFiles,
    heavyDirs,
    estimatedSavedBytesPerWorktree: heavyDirs
      .filter((d) => d.recommended)
      .reduce((sum, d) => sum + d.estimatedBytes, 0),
    existingOrcaYaml,
    existingWorktreeInclude,
    recommendations: {
      lite: {
        yamlText: liteYaml,
        includeText: recommendedInclude,
      },
      full: {
        yamlText: fullYaml,
        includeText: recommendedInclude,
      },
    },
  };
}

function inspectYamlStructure(yamlText) {
  const errors = [];
  const warnings = [];
  const lines = String(yamlText || '').split(/\r?\n/);

  const topKeys = [];
  const sharedDirectories = [];
  let setupAgentStartupPolicy = '';
  let inBlockScalar = false;
  let blockScalarIndent = -1;
  let inSharedDirs = false;
  let sharedDirsIndent = -1;
  const scopeStack = [{ indent: -1, keys: new Set() }];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx];
    const lineNo = idx + 1;
    const trimmed = rawLine.trim();
    const indent = rawLine.search(/\S/);

    if (inBlockScalar) {
      if (trimmed === '' || indent > blockScalarIndent) {
        continue;
      }
      inBlockScalar = false;
      blockScalarIndent = -1;
    }

    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    if (inSharedDirs) {
      if (indent > sharedDirsIndent && trimmed.startsWith('-')) {
        const item = trimmed.slice(1).trim().replace(/^["']|["']$/g, '');
        if (item) sharedDirectories.push({ path: item, line: lineNo });
        continue;
      }
      if (indent <= sharedDirsIndent && !trimmed.startsWith('-')) {
        inSharedDirs = false;
      }
    }

    // List item line resets deeper mapping scopes when needed
    if (trimmed.startsWith('- ')) {
      while (scopeStack.length > 1 && scopeStack[scopeStack.length - 1].indent >= indent) {
        scopeStack.pop();
      }
      continue;
    }

    const kvMatch = rawLine.match(/^(\s*)([A-Za-z0-9_.-]+)\s*:(?:\s*(.*))?$/);
    if (!kvMatch) {
      continue;
    }
    const keyIndent = kvMatch[1].length;
    const key = kvMatch[2];
    const rest = (kvMatch[3] || '').trim();

    while (scopeStack.length > 1 && scopeStack[scopeStack.length - 1].indent > keyIndent) {
      scopeStack.pop();
    }
    if (scopeStack[scopeStack.length - 1].indent < keyIndent) {
      scopeStack.push({ indent: keyIndent, keys: new Set() });
    }
    const currentScope = scopeStack[scopeStack.length - 1];
    if (currentScope.keys.has(key)) {
      errors.push(
        `Dòng ${lineNo}: Trùng khóa "${key}". Parser của Orca sẽ từ chối toàn bộ file orca.yaml nếu có khóa trùng lặp.`
      );
    } else {
      currentScope.keys.add(key);
    }

    if (keyIndent === 0) {
      topKeys.push(key);
      if (key === 'setupRunPolicy' || key === 'commandSourcePolicy') {
        errors.push(
          `Dòng ${lineNo}: Khóa "${key}" thuộc Settings của Orca, không hợp lệ trong orca.yaml.`
        );
      }
      if (key === 'setupAgentStartupPolicy') {
        setupAgentStartupPolicy = rest.replace(/^["']|["']$/g, '');
        if (
          setupAgentStartupPolicy &&
          setupAgentStartupPolicy !== 'start-immediately' &&
          setupAgentStartupPolicy !== 'wait-for-setup'
        ) {
          errors.push(
            `Dòng ${lineNo}: setupAgentStartupPolicy phải là "start-immediately" hoặc "wait-for-setup".`
          );
        }
      }
    }

    if (key === 'sharedDirectories') {
      inSharedDirs = true;
      sharedDirsIndent = keyIndent;
    }

    if (/^[|>][+-]?\d*$/.test(rest)) {
      inBlockScalar = true;
      blockScalarIndent = keyIndent;
    }

    if (Buffer.byteLength(rest, 'utf8') > MAX_FIELD_BYTES || rest.length > MAX_FIELD_BYTES) {
      warnings.push(`Dòng ${lineNo}: Trường "${key}" vượt quá giới hạn 64 KiB của Orca.`);
    }
  }

  return {
    errors,
    warnings,
    topKeys,
    sharedDirectories,
    setupAgentStartupPolicy,
  };
}

export async function validateOrcaConfig({ projectPath = '', yamlText = '', includeText = '' } = {}) {
  const errors = [];
  const warnings = [];
  const hasProject = Boolean(projectPath && existsSync(projectPath));
  let isGitRepo = false;
  if (hasProject) {
    const gitRes = await runGit(projectPath, ['rev-parse', '--is-inside-work-tree']);
    isGitRepo = gitRes.ok && gitRes.stdout === 'true';
  }

  let parsedSummary = {
    topKeys: [],
    sharedDirectories: [],
    includeEntries: [],
    setupAgentStartupPolicy: '',
  };

  if (typeof yamlText === 'string' && yamlText.trim()) {
    const yamlBytes = Buffer.byteLength(yamlText, 'utf8');
    if (yamlBytes > MAX_ORCA_YAML_BYTES || yamlText.length > MAX_ORCA_YAML_BYTES) {
      errors.push('orca.yaml vượt quá giới hạn 256 KiB của Orca.');
    }
    const inspected = inspectYamlStructure(yamlText);
    errors.push(...inspected.errors);
    warnings.push(...inspected.warnings);
    parsedSummary.topKeys = inspected.topKeys;
    parsedSummary.setupAgentStartupPolicy = inspected.setupAgentStartupPolicy;

    if (inspected.sharedDirectories.length > MAX_SHARED_DIRS) {
      warnings.push(
        `worktree.sharedDirectories có ${inspected.sharedDirectories.length} mục; Orca chỉ đọc tối đa 100 mục đầu.`
      );
    }

    for (const item of inspected.sharedDirectories.slice(0, MAX_SHARED_DIRS)) {
      const checked = validateRelativePath(item.path);
      if (!checked.ok) {
        errors.push(`orca.yaml dòng ${item.line} (${item.path}): ${checked.error}`);
        continue;
      }
      parsedSummary.sharedDirectories.push(checked.normalized);
      if (hasProject) {
        const full = join(projectPath, checked.normalized);
        if (!existsSync(full)) {
          warnings.push(
            `sharedDirectories "${checked.normalized}" chưa tồn tại ở thư mục gốc nên Orca sẽ bỏ qua cho đến khi được tạo.`
          );
        } else {
          try {
            const st = statSync(full);
            if (!st.isDirectory()) {
              errors.push(
                `sharedDirectories "${checked.normalized}" là tệp, không phải thư mục. Nếu muốn copy tệp nhỏ hãy đưa vào .worktreeinclude.`
              );
            }
          } catch {
            // ignore
          }
          if (isGitRepo && !(await checkGitIgnored(projectPath, checked.normalized))) {
            warnings.push(
              `sharedDirectories "${checked.normalized}" hiện KHÔNG nằm trong .gitignore. Orca chỉ chia sẻ các thư mục bị gitignore.`
            );
          }
        }
      }
    }
  }

  if (typeof includeText === 'string' && includeText.trim()) {
    const incBytes = Buffer.byteLength(includeText, 'utf8');
    if (incBytes > MAX_ORCA_YAML_BYTES) {
      errors.push('.worktreeinclude vượt quá giới hạn 256 KiB của Orca.');
    }
    const lines = includeText.split(/\r?\n/);
    let candidateCount = 0;

    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i].trim();
      const lineNo = i + 1;
      if (!raw || raw.startsWith('#')) continue;
      if (raw.startsWith('!')) {
        warnings.push(`.worktreeinclude dòng ${lineNo} ("${raw}"): Orca bỏ qua mẫu phủ định "!".`);
        continue;
      }
      if (raw.includes('*') || raw.includes('?')) {
        errors.push(
          `.worktreeinclude dòng ${lineNo} ("${raw}"): Orca không hỗ trợ ký tự đại diện (* hoặc ?), hãy ghi rõ tên file cụ thể.`
        );
        continue;
      }
      const checked = validateRelativePath(raw);
      if (!checked.ok) {
        errors.push(`.worktreeinclude dòng ${lineNo} ("${raw}"): ${checked.error}`);
        continue;
      }
      candidateCount += 1;
      if (candidateCount > MAX_INCLUDE_ENTRIES) {
        warnings.push('.worktreeinclude vượt quá 1.000 dòng hợp lệ; các dòng sau sẽ bị Orca bỏ qua.');
        break;
      }
      parsedSummary.includeEntries.push(checked.normalized);

      if (hasProject) {
        const full = join(projectPath, checked.normalized);
        if (!existsSync(full)) {
          warnings.push(
            `.worktreeinclude "${checked.normalized}" hiện chưa tồn tại ở thư mục gốc nên sẽ được bỏ qua.`
          );
        } else {
          try {
            const st = statSync(full);
            if (st.isDirectory()) {
              warnings.push(
                `.worktreeinclude "${checked.normalized}" là thư mục: copy sang từng worktree sẽ tốn ổ đĩa. Nên chuyển sang worktree.sharedDirectories nếu có thể.`
              );
            } else if (st.size > LARGE_INCLUDE_FILE_WARN_BYTES) {
              const mb = (st.size / (1024 * 1024)).toFixed(1);
              warnings.push(
                `.worktreeinclude "${checked.normalized}" nặng ${mb} MB — sẽ nhân bản dung lượng mỗi lần tạo worktree.`
              );
            }
          } catch {
            // ignore
          }
          if (isGitRepo && !(await checkGitIgnored(projectPath, checked.normalized))) {
            warnings.push(
              `.worktreeinclude "${checked.normalized}" KHÔNG bị gitignore. Orca chỉ copy các file gitignored.`
            );
          }
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    parsedSummary,
  };
}

export async function applyProjectSetup({
  projectPath,
  yamlText = '',
  includeText = '',
  createBackup = true,
}) {
  const absPath = resolve(String(projectPath || '').trim());
  if (!existsSync(absPath)) {
    throw new Error(`Thư mục dự án không tồn tại: ${absPath}`);
  }
  const validation = await validateOrcaConfig({
    projectPath: absPath,
    yamlText,
    includeText,
  });
  if (!validation.valid) {
    const err = new Error(validation.errors[0] || 'Cấu hình chưa hợp lệ.');
    err.validation = validation;
    throw err;
  }

  const writtenFiles = [];
  const backups = [];

  if (typeof yamlText === 'string' && yamlText.trim()) {
    const target = join(absPath, 'orca.yaml');
    if (createBackup && existsSync(target)) {
      const bak = `${target}.bak`;
      copyFileSync(target, bak);
      backups.push(bak);
    }
    const content = yamlText.endsWith('\n') ? yamlText : `${yamlText}\n`;
    writeFileSync(target, content, 'utf8');
    writtenFiles.push(target);
  }

  if (typeof includeText === 'string' && includeText.trim()) {
    const target = join(absPath, '.worktreeinclude');
    if (createBackup && existsSync(target)) {
      const bak = `${target}.bak`;
      copyFileSync(target, bak);
      backups.push(bak);
    }
    const content = includeText.endsWith('\n') ? includeText : `${includeText}\n`;
    writeFileSync(target, content, 'utf8');
    writtenFiles.push(target);
  }

  return {
    writtenFiles,
    backups,
    warnings: validation.warnings,
    validation,
  };
}
