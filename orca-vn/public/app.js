import { renderModelsView } from './views/models.js';
import { renderResourcesView } from './views/resources.js';
import { renderSetupView } from './views/setup.js';
import { renderWorkspacesView } from './views/workspaces.js';

const viewRoot = document.getElementById('view-root');
const orcaPill = document.getElementById('orca-pill');
const orcaPillText = document.getElementById('orca-pill-text');
const ramPill = document.getElementById('ram-pill');
const demoBadge = document.getElementById('demo-badge');
const cliBanner = document.getElementById('cli-banner');
const cliBannerTitle = document.getElementById('cli-banner-title');
const cliBannerText = document.getElementById('cli-banner-text');
const cliPathForm = document.getElementById('cli-path-form');
const cliPathInput = document.getElementById('cli-path-input');
const btnRefreshNow = document.getElementById('btn-refresh-now');
const btnOpenOrca = document.getElementById('btn-open-orca');
const btnThemeToggle = document.getElementById('btn-theme-toggle');
const sidebarRefreshLabel = document.getElementById('sidebar-refresh-label');
const sidebarAppRam = document.getElementById('sidebar-app-ram');
const toastStack = document.getElementById('toast-stack');

const confirmModal = document.getElementById('confirm-modal');
const confirmTitle = document.getElementById('confirm-title');
const confirmMessage = document.getElementById('confirm-message');
const confirmCancel = document.getElementById('confirm-cancel');
const confirmOk = document.getElementById('confirm-ok');

const pinModal = document.getElementById('pin-modal');
const pinForm = document.getElementById('pin-form');
const pinInput = document.getElementById('pin-input');
const pinError = document.getElementById('pin-error');

const state = {
  activeTab: 'workspaces',
  pin: sessionStorage.getItem('orcavn_pin') || '',
  pinRequired: false,
  overview: null,
  modelsData: null,
  resourcesData: null,
  agentCatalogCache: {},
  activeReader: null,
  quickChat: {
    providerId: 'local-ollama',
    model: 'qwen2.5:7b',
    messages: [],
    lastUsage: null,
  },
  taskDraft: {
    presetId: '',
    repo: '',
    name: '',
    branch: '',
    baseBranch: '',
    agent: 'claude',
    model: '',
    effort: '',
    surface: 'chat',
    setup: 'inherit',
    prompt: '',
  },
  providerDraft: {
    id: '',
    name: '',
    kind: 'openai-compatible',
    baseUrl: '',
    apiKey: '',
    defaultModel: '',
  },
  presetDraft: {
    id: '',
    name: '',
    type: 'orca-cli',
    agent: 'claude',
    providerId: 'local-ollama',
    model: '',
    effort: '',
    surface: 'chat',
    notes: '',
  },
  setup: {
    projectPath: '',
    targetOs: navigator.userAgent.includes('Windows') ? 'win32' : 'posix',
    mode: 'lite',
    analysis: null,
    yamlText: '',
    includeText: '',
    selectedShared: [],
    selectedInclude: [],
    validation: null,
  },
  diskScan: null,
  cleanupPreview: null,
};

let pollTimer = null;
let confirmResolver = null;

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = n;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function showToast(message, kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = String(message || '');
  toastStack.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
}

export function openConfirm(title, message, okLabel = 'Xác nhận thực hiện') {
  confirmTitle.textContent = title || 'Xác nhận thao tác';
  confirmMessage.textContent = message || '';
  confirmOk.textContent = okLabel;
  confirmModal.classList.remove('hidden');
  confirmOk.focus();
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

function closeConfirm(result) {
  confirmModal.classList.add('hidden');
  if (confirmResolver) {
    const res = confirmResolver;
    confirmResolver = null;
    res(result);
  }
}

confirmCancel.addEventListener('click', () => closeConfirm(false));
confirmOk.addEventListener('click', () => closeConfirm(true));
confirmModal.addEventListener('click', (e) => {
  if (e.target === confirmModal) closeConfirm(false);
});

export async function copyText(text, label = 'Đã sao chép lệnh') {
  try {
    await navigator.clipboard.writeText(String(text || ''));
    showToast(label, 'ok');
  } catch {
    showToast('Không tự sao chép được, bạn hãy bôi đen và copy thủ công.', 'warn');
  }
}

export async function api(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = { ...(options.headers || {}) };
  if (['POST', 'PUT', 'DELETE'].includes(method)) {
    headers['Content-Type'] = 'application/json';
  }
  if (state.pin) {
    headers['X-OrcaVN-Pin'] = state.pin;
  }
  const fetchOpts = { ...options, method, headers };
  if (options.body && typeof options.body !== 'string') {
    fetchOpts.body = JSON.stringify(options.body);
  } else if (!fetchOpts.body && ['POST', 'PUT', 'DELETE'].includes(method)) {
    fetchOpts.body = '{}';
  }

  const res = await fetch(url, fetchOpts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data?.pinRequired) {
    state.pinRequired = true;
    pinModal.classList.remove('hidden');
    pinInput.focus();
    throw new Error(data.error || 'Yêu cầu mã PIN LAN.');
  }
  if (!res.ok) {
    throw new Error(data?.error || `Lỗi máy chủ (${res.status}).`);
  }
  return data;
}

function updateTopBar() {
  const ov = state.overview;
  if (!ov) return;

  if (ov.demoMode) {
    demoBadge.classList.remove('hidden');
  } else {
    demoBadge.classList.add('hidden');
  }

  const st = ov.orcaStatus || {};
  orcaPill.className = 'status-pill';
  if (st.state === 'connected') {
    orcaPill.classList.add('status-ok');
    orcaPillText.textContent = ov.demoMode
      ? 'Orca: Mô phỏng (--demo)'
      : `Orca: Đã kết nối${st.version ? ` (${st.version})` : ''}`;
    cliBanner.classList.add('hidden');
  } else if (st.state === 'stopped') {
    orcaPill.classList.add('status-warn');
    orcaPillText.textContent = 'Orca: Chưa mở';
    cliBanner.classList.add('hidden');
  } else if (st.state === 'cli_not_registered') {
    orcaPill.classList.add('status-warn');
    orcaPillText.textContent = 'Orca: Chưa bật CLI';
    cliBannerTitle.textContent = 'Đã phát hiện Orca trên máy nhưng chưa bật Orca CLI';
    cliBannerText.textContent =
      'Chỉ cần làm 1 lần: Mở app Orca → Settings → General → Orca CLI → bấm Register. Hoặc trỏ đường dẫn file orca/orca.cmd ở bên phải.';
    cliPathInput.value = ov.config?.orcaCliPath || '';
    cliBanner.classList.remove('hidden');
  } else {
    orcaPill.classList.add('status-err');
    orcaPillText.textContent = 'Orca: Chưa tìm thấy CLI';
    cliBannerTitle.textContent = 'Chưa tìm thấy Orca CLI trên máy';
    cliBannerText.textContent =
      'Nếu đã cài Orca, vào Settings → General → Orca CLI → Register rồi bấm Làm mới, hoặc dán đường dẫn trực tiếp bên cạnh. Các tính năng quét AI cục bộ, Ollama và Setup Môi trường vẫn dùng bình thường.';
    cliPathInput.value = ov.config?.orcaCliPath || '';
    cliBanner.classList.remove('hidden');
  }

  const mem = ov.memory;
  if (mem) {
    ramPill.textContent = `RAM trống: ${formatBytes(mem.freeBytes)} / ${formatBytes(mem.totalBytes)}`;
    sidebarAppRam.textContent = formatBytes(mem.appRssBytes);
  }

  const mode = ov.config?.refreshMode || 'smart';
  sidebarRefreshLabel.textContent = mode === 'smart' ? 'Thông minh (8s)' : 'Thủ công (0 timer)';
}

function isUserEditingInView() {
  const active = document.activeElement;
  if (!active || !viewRoot.contains(active)) return false;
  const tag = active.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function buildViewContext() {
  return {
    state,
    api,
    escapeHtml,
    formatBytes,
    showToast,
    openConfirm,
    copyText,
    refreshOverview,
    refreshModels,
    refreshResources,
    switchTab,
    renderActiveTab,
    setSelectedSetupProject(projectPath) {
      state.setup.projectPath = projectPath || '';
      switchTab('setup');
    },
  };
}

function renderActiveTab() {
  const ctx = buildViewContext();
  if (state.activeTab === 'workspaces') {
    renderWorkspacesView(viewRoot, ctx);
  } else if (state.activeTab === 'models') {
    renderModelsView(viewRoot, ctx);
  } else if (state.activeTab === 'setup') {
    renderSetupView(viewRoot, ctx);
  } else if (state.activeTab === 'resources') {
    renderResourcesView(viewRoot, ctx);
  }
}

async function refreshOverview({ silent = false } = {}) {
  try {
    const data = await api('/api/overview');
    state.overview = data;
    if (!state.taskDraft.repo && data.repos?.length) {
      state.taskDraft.repo = `id:${data.repos[0].id}`;
    }
    if (!state.setup.projectPath) {
      state.setup.projectPath = data.repos?.[0]?.path || data.config?.recentProjects?.[0] || data.repoRoot || '';
    }
    if (data.config?.ollamaHost && !state.quickChat.providerId) {
      state.quickChat.providerId = 'local-ollama';
    }
    updateTopBar();
    syncPollingSchedule();
    if (!silent || !isUserEditingInView()) {
      if (state.activeTab === 'workspaces' || !silent) {
        renderActiveTab();
      }
    }
  } catch (err) {
    if (!silent) showToast(err.message, 'err');
  }
}

async function refreshModels({ silent = false } = {}) {
  try {
    const data = await api('/api/models');
    state.modelsData = data;
    if (data.ollama?.models?.length && state.quickChat.providerId === 'local-ollama') {
      const hasCurrent = data.ollama.models.some((m) => m.name === state.quickChat.model);
      if (!hasCurrent) {
        state.quickChat.model = data.ollama.models[0].name;
      }
    }
    if (!silent || (!isUserEditingInView() && state.activeTab === 'models')) {
      if (state.activeTab === 'models') renderActiveTab();
    }
  } catch (err) {
    if (!silent) showToast(err.message, 'err');
  }
}

async function refreshResources({ silent = false } = {}) {
  try {
    const data = await api('/api/resources');
    state.resourcesData = data;
    if (!silent || (!isUserEditingInView() && state.activeTab === 'resources')) {
      if (state.activeTab === 'resources') renderActiveTab();
    }
  } catch (err) {
    if (!silent) showToast(err.message, 'err');
  }
}

async function switchTab(tab) {
  state.activeTab = tab;
  for (const btn of document.querySelectorAll('.nav-item')) {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  }
  renderActiveTab();
  if (tab === 'workspaces') {
    await Promise.all([refreshOverview({ silent: true }), state.modelsData ? Promise.resolve() : refreshModels({ silent: true })]);
    renderActiveTab();
  } else if (tab === 'models') {
    await refreshModels();
  } else if (tab === 'resources') {
    await refreshResources();
  } else if (tab === 'setup') {
    if (!state.overview) await refreshOverview();
  }
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function syncPollingSchedule() {
  stopPolling();
  const mode = state.overview?.config?.refreshMode || 'smart';
  if (mode !== 'smart') return;
  if (document.visibilityState !== 'visible') return;
  pollTimer = setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (state.activeTab === 'workspaces') {
      refreshOverview({ silent: true });
    } else if (state.activeTab === 'resources') {
      refreshResources({ silent: true });
      refreshOverview({ silent: true });
    } else {
      refreshOverview({ silent: true });
    }
  }, 8000);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    syncPollingSchedule();
    if (state.overview) {
      refreshOverview({ silent: true });
    }
  } else {
    stopPolling();
  }
});

for (const btn of document.querySelectorAll('.nav-item')) {
  btn.addEventListener('click', () => {
    switchTab(btn.dataset.tab);
  });
}

btnRefreshNow.addEventListener('click', async () => {
  await refreshOverview();
  if (state.activeTab === 'models') await refreshModels();
  if (state.activeTab === 'resources') await refreshResources();
  showToast('Đã cập nhật dữ liệu mới nhất.', 'ok');
});

btnOpenOrca.addEventListener('click', async () => {
  btnOpenOrca.disabled = true;
  try {
    const res = await api('/api/orca/open', { method: 'POST', body: {} });
    showToast(res.message || 'Đã gửi lệnh mở Orca.', 'ok');
    await refreshOverview();
  } catch (err) {
    showToast(err.message, 'err');
  } finally {
    btnOpenOrca.disabled = false;
  }
});

cliPathForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await api('/api/orca/cli-path', {
      method: 'POST',
      body: { cliPath: cliPathInput.value.trim() },
    });
    showToast(
      res.orcaStatus?.state === 'connected'
        ? 'Đã kết nối với Orca CLI!'
        : 'Đã lưu đường dẫn Orca CLI.',
      'ok'
    );
    await refreshOverview();
  } catch (err) {
    showToast(err.message, 'err');
  }
});

function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('orcavn_theme', next);
  btnThemeToggle.textContent = next === 'dark' ? 'Giao diện sáng' : 'Giao diện tối';
}

btnThemeToggle.addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme');
  applyTheme(cur === 'dark' ? 'light' : 'dark');
});

pinForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  pinError.classList.add('hidden');
  const candidate = pinInput.value.trim();
  try {
    await api('/api/auth/verify', { method: 'POST', body: { pin: candidate } });
    state.pin = candidate;
    sessionStorage.setItem('orcavn_pin', candidate);
    pinModal.classList.add('hidden');
    pinInput.value = '';
    await bootstrap();
  } catch (err) {
    pinError.textContent = err.message;
    pinError.classList.remove('hidden');
  }
});

async function bootstrap() {
  applyTheme(localStorage.getItem('orcavn_theme') || 'light');
  try {
    const health = await api('/api/health');
    if (health.pinRequired && !state.pin) {
      pinModal.classList.remove('hidden');
      pinInput.focus();
      return;
    }
    await Promise.all([refreshOverview(), refreshModels({ silent: true })]);
    renderActiveTab();
  } catch (err) {
    viewRoot.innerHTML = `<div class="panel"><p class="text-err">${escapeHtml(err.message)}</p></div>`;
  }
}

bootstrap();
