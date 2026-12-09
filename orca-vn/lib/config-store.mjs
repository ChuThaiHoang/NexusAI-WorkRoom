import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const DEFAULT_PRESETS = [
  {
    id: 'code-chinh',
    name: 'Code chính',
    type: 'orca-cli',
    agent: 'claude',
    model: '',
    effort: '',
    surface: 'chat',
    notes: 'Ưu tiên tác vụ code chính trong Orca',
  },
  {
    id: 'sua-nhanh',
    name: 'Sửa nhanh',
    type: 'orca-cli',
    agent: 'codex',
    model: '',
    effort: 'medium',
    surface: 'chat',
    notes: 'Sửa lỗi nhỏ, review nhanh',
  },
  {
    id: 'ollama-offline',
    name: 'Ollama cục bộ',
    type: 'provider',
    providerId: 'local-ollama',
    model: 'qwen2.5:7b',
    notes: 'Hỏi nhanh không tốn quota CLI',
  },
];

export function getDefaultState() {
  return {
    orcaCliPath: '',
    refreshMode: 'smart',
    ollamaHost: 'http://127.0.0.1:11434',
    providers: [],
    presets: DEFAULT_PRESETS.map((p) => ({ ...p })),
    recentProjects: [],
  };
}

export function resolveConfigDir(configDir) {
  if (configDir && typeof configDir === 'string') {
    return resolve(configDir);
  }
  if (process.env.ORCA_VN_CONFIG_DIR) {
    return resolve(process.env.ORCA_VN_CONFIG_DIR);
  }
  return join(homedir(), '.orca-vn');
}

export function getStatePath(configDir) {
  return join(resolveConfigDir(configDir), 'state.json');
}

function normalizeState(raw) {
  const base = getDefaultState();
  if (!raw || typeof raw !== 'object') {
    return base;
  }
  return {
    orcaCliPath: typeof raw.orcaCliPath === 'string' ? raw.orcaCliPath.trim() : base.orcaCliPath,
    refreshMode: raw.refreshMode === 'manual' ? 'manual' : 'smart',
    ollamaHost:
      typeof raw.ollamaHost === 'string' && raw.ollamaHost.trim()
        ? raw.ollamaHost.trim().replace(/\/+$/, '')
        : base.ollamaHost,
    providers: Array.isArray(raw.providers)
      ? raw.providers
          .filter((p) => p && typeof p === 'object' && typeof p.id === 'string' && p.id.trim())
          .map((p) => ({
            id: p.id.trim(),
            name: String(p.name || p.id).trim(),
            kind: p.kind === 'ollama' ? 'ollama' : 'openai-compatible',
            baseUrl: String(p.baseUrl || '').trim().replace(/\/+$/, ''),
            apiKey: typeof p.apiKey === 'string' ? p.apiKey : '',
            defaultModel: String(p.defaultModel || '').trim(),
            enabled: p.enabled !== false,
          }))
      : base.providers,
    presets: Array.isArray(raw.presets)
      ? raw.presets
          .filter((p) => p && typeof p === 'object' && typeof p.id === 'string' && p.id.trim())
          .map((p) => ({
            id: p.id.trim(),
            name: String(p.name || p.id).trim(),
            type: p.type === 'provider' ? 'provider' : 'orca-cli',
            agent: typeof p.agent === 'string' ? p.agent.trim() : '',
            providerId: typeof p.providerId === 'string' ? p.providerId.trim() : '',
            model: typeof p.model === 'string' ? p.model.trim() : '',
            effort: typeof p.effort === 'string' ? p.effort.trim() : '',
            surface: p.surface === 'terminal' ? 'terminal' : 'chat',
            notes: typeof p.notes === 'string' ? p.notes.trim() : '',
          }))
      : base.presets,
    recentProjects: Array.isArray(raw.recentProjects)
      ? [
          ...new Set(
            raw.recentProjects
              .filter((item) => typeof item === 'string' && item.trim())
              .map((item) => resolve(item.trim()))
          ),
        ].slice(0, 15)
      : base.recentProjects,
  };
}

export function loadConfig(configDir) {
  const dir = resolveConfigDir(configDir);
  const filePath = join(dir, 'state.json');
  if (!existsSync(filePath)) {
    const initial = getDefaultState();
    saveConfig(initial, dir);
    return initial;
  }
  try {
    const content = readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(content);
    return normalizeState(parsed);
  } catch {
    return getDefaultState();
  }
}

export function saveConfig(state, configDir) {
  const dir = resolveConfigDir(configDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const normalized = normalizeState(state);
  const filePath = join(dir, 'state.json');
  const tmpPath = join(dir, `state.json.${process.pid}.${Date.now()}.tmp`);
  const payload = JSON.stringify(normalized, null, 2) + '\n';
  writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
  renameSync(tmpPath, filePath);
  if (process.platform !== 'win32') {
    try {
      chmodSync(filePath, 0o600);
    } catch {
      // Ignore permission adjustment errors on restricted filesystems
    }
  }
  return normalized;
}

export function redactConfigForClient(state) {
  const normalized = normalizeState(state);
  return {
    orcaCliPath: normalized.orcaCliPath,
    refreshMode: normalized.refreshMode,
    ollamaHost: normalized.ollamaHost,
    providers: normalized.providers.map((p) => {
      const hasApiKey = Boolean(p.apiKey);
      const suffix = p.apiKey && p.apiKey.length >= 4 ? p.apiKey.slice(-4) : p.apiKey;
      return {
        id: p.id,
        name: p.name,
        kind: p.kind,
        baseUrl: p.baseUrl,
        defaultModel: p.defaultModel,
        enabled: p.enabled,
        hasApiKey,
        apiKeyPreview: hasApiKey ? `••••${suffix}` : '',
      };
    }),
    presets: normalized.presets.map((p) => ({ ...p })),
    recentProjects: [...normalized.recentProjects],
  };
}

function slugifyId(text, fallbackPrefix) {
  const cleaned = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || `${fallbackPrefix}-${Date.now().toString(36)}`;
}

export function upsertProvider(state, input) {
  if (!input || typeof input !== 'object') {
    throw new Error('Dữ liệu nhà cung cấp không hợp lệ.');
  }
  const next = normalizeState(state);
  const name = String(input.name || '').trim();
  const baseUrl = String(input.baseUrl || '').trim().replace(/\/+$/, '');
  if (!name) {
    throw new Error('Tên nhà cung cấp không được để trống.');
  }
  if (!baseUrl) {
    throw new Error('Địa chỉ Base URL không được để trống.');
  }
  const id = (typeof input.id === 'string' && input.id.trim()) || slugifyId(name, 'provider');
  const existingIdx = next.providers.findIndex((p) => p.id === id);
  const existing = existingIdx >= 0 ? next.providers[existingIdx] : null;

  let apiKey = existing ? existing.apiKey : '';
  if (input.clearApiKey === true) {
    apiKey = '';
  } else if (typeof input.apiKey === 'string' && input.apiKey.trim() !== '') {
    apiKey = input.apiKey.trim();
  }

  const record = {
    id,
    name,
    kind: input.kind === 'ollama' ? 'ollama' : 'openai-compatible',
    baseUrl,
    apiKey,
    defaultModel: String(input.defaultModel || '').trim(),
    enabled: input.enabled !== false,
  };

  if (existingIdx >= 0) {
    next.providers[existingIdx] = record;
  } else {
    next.providers.push(record);
  }
  return { state: next, provider: record };
}

export function deleteProvider(state, id) {
  const next = normalizeState(state);
  const before = next.providers.length;
  next.providers = next.providers.filter((p) => p.id !== id);
  return { state: next, removed: next.providers.length < before };
}

export function upsertPreset(state, input) {
  if (!input || typeof input !== 'object') {
    throw new Error('Dữ liệu Preset không hợp lệ.');
  }
  const next = normalizeState(state);
  const name = String(input.name || '').trim();
  if (!name) {
    throw new Error('Tên Preset không được để trống.');
  }
  const id = (typeof input.id === 'string' && input.id.trim()) || slugifyId(name, 'preset');
  const type = input.type === 'provider' ? 'provider' : 'orca-cli';
  const record = {
    id,
    name,
    type,
    agent: type === 'orca-cli' ? String(input.agent || 'claude').trim() : '',
    providerId: type === 'provider' ? String(input.providerId || 'local-ollama').trim() : '',
    model: String(input.model || '').trim(),
    effort: type === 'orca-cli' ? String(input.effort || '').trim() : '',
    surface: input.surface === 'terminal' ? 'terminal' : 'chat',
    notes: String(input.notes || '').trim(),
  };

  const idx = next.presets.findIndex((p) => p.id === id);
  if (idx >= 0) {
    next.presets[idx] = record;
  } else {
    next.presets.push(record);
  }
  return { state: next, preset: record };
}

export function deletePreset(state, id) {
  const next = normalizeState(state);
  const before = next.presets.length;
  next.presets = next.presets.filter((p) => p.id !== id);
  return { state: next, removed: next.presets.length < before };
}

export function rememberProject(state, projectPath) {
  if (typeof projectPath !== 'string' || !projectPath.trim()) {
    return normalizeState(state);
  }
  const next = normalizeState(state);
  const abs = resolve(projectPath.trim());
  next.recentProjects = [abs, ...next.recentProjects.filter((p) => p !== abs)].slice(0, 15);
  return next;
}
