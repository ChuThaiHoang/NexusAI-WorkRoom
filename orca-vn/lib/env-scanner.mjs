import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const AGENT_CATALOG = [
  {
    id: 'claude',
    name: 'Claude Code',
    role: 'agent',
    command: 'claude',
    versionArgs: ['--version'],
    authDirs: ['.claude'],
    installHint: 'npm install -g @anthropic-ai/claude-code',
    loginHint: 'claude login',
  },
  {
    id: 'codex',
    name: 'OpenAI Codex CLI',
    role: 'agent',
    command: 'codex',
    versionArgs: ['--version'],
    authDirs: ['.codex'],
    installHint: 'npm install -g @openai/codex',
    loginHint: 'codex login',
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    role: 'agent',
    command: 'gemini',
    versionArgs: ['--version'],
    authDirs: ['.gemini'],
    installHint: 'npm install -g @google/gemini-cli',
    loginHint: 'gemini',
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    role: 'agent',
    command: 'opencode',
    versionArgs: ['--version'],
    authDirs: ['.config/opencode', '.local/share/opencode'],
    installHint: 'npm install -g opencode-ai',
    loginHint: 'opencode auth login',
  },
  {
    id: 'cursor',
    name: 'Cursor CLI',
    role: 'agent',
    command: 'cursor',
    versionArgs: ['--version'],
    authDirs: ['.cursor'],
    installHint: 'Cài Cursor IDE rồi bật Shell Command: Install "cursor" command',
    loginHint: 'Đăng nhập trong ứng dụng Cursor',
  },
  {
    id: 'agy',
    name: 'Antigravity CLI',
    role: 'agent',
    command: 'agy',
    versionArgs: ['--version'],
    authDirs: ['.gemini/antigravity'],
    installHint: 'Cài Antigravity CLI từ trang hướng dẫn chính thức',
    loginHint: 'agy auth login',
  },
  {
    id: 'aider',
    name: 'Aider',
    role: 'agent',
    command: 'aider',
    versionArgs: ['--version'],
    authDirs: [],
    installHint: 'pip install aider-install && aider-install',
    loginHint: 'Đặt biến môi trường API Key (OPENAI_API_KEY / ANTHROPIC_API_KEY)',
  },
  {
    id: 'ollama',
    name: 'Ollama (Local AI)',
    role: 'runtime',
    command: 'ollama',
    versionArgs: ['--version'],
    authDirs: ['.ollama'],
    installHint: 'Tải miễn phí tại https://ollama.com/download',
    loginHint: 'Không cần đăng nhập — chạy ollama serve trên máy',
  },
  {
    id: 'git',
    name: 'Git',
    role: 'tool',
    command: 'git',
    versionArgs: ['--version'],
    authDirs: [],
    installHint: 'Tải Git tại https://git-scm.com/downloads',
    loginHint: 'git config --global user.name "..."',
  },
  {
    id: 'gh',
    name: 'GitHub CLI',
    role: 'tool',
    command: 'gh',
    versionArgs: ['--version'],
    authDirs: ['.config/gh'],
    installHint: 'winget install GitHub.cli (hoặc brew install gh)',
    loginHint: 'gh auth login',
  },
];

async function findCommandPath(command, platform = process.platform) {
  const finder = platform === 'win32' ? 'where' : 'which';
  try {
    const { stdout } = await execFileAsync(finder, [command], {
      timeout: 2500,
      windowsHide: true,
    });
    const first = String(stdout || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    return first || '';
  } catch {
    return '';
  }
}

async function readVersion(commandPath, args, platform = process.platform) {
  try {
    const lower = commandPath.toLowerCase();
    const needsCmd = platform === 'win32' && (lower.endsWith('.cmd') || lower.endsWith('.bat'));
    const file = needsCmd ? process.env.ComSpec || 'cmd.exe' : commandPath;
    const finalArgs = needsCmd ? ['/d', '/s', '/c', commandPath, ...args] : args;
    const { stdout, stderr } = await execFileAsync(file, finalArgs, {
      timeout: 2500,
      windowsHide: true,
    });
    const line = String(stdout || stderr || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    return line ? line.slice(0, 80) : '';
  } catch {
    return '';
  }
}

export async function scanLocalAgents({
  platform = process.platform,
  homeDir = homedir(),
  existsFn = existsSync,
} = {}) {
  const results = await Promise.all(
    AGENT_CATALOG.map(async (item) => {
      const execPath = await findCommandPath(item.command, platform);
      const installed = Boolean(execPath);
      const version = installed ? await readVersion(execPath, item.versionArgs, platform) : '';
      const hasAuthMarker = item.authDirs.some((rel) => existsFn(join(homeDir, rel)));

      let status = 'not_installed';
      if (installed) {
        if (item.authDirs.length === 0 || hasAuthMarker) {
          status = 'ready';
        } else {
          status = 'installed_check_login';
        }
      }

      return {
        id: item.id,
        name: item.name,
        role: item.role,
        command: item.command,
        installedLocally: installed,
        execPath,
        version,
        hasAuthMarker,
        status,
        installHint: item.installHint,
        loginHint: item.loginHint,
      };
    })
  );
  return results;
}

export function mergeAgentInventory(orcaAgents = [], localAgents = []) {
  const orcaMap = new Map();
  for (const a of orcaAgents || []) {
    if (a && a.id) {
      orcaMap.set(a.id, a);
    }
  }
  const localMap = new Map();
  for (const a of localAgents || []) {
    if (a && a.id) {
      localMap.set(a.id, a);
    }
  }

  const allIds = [...new Set([...orcaMap.keys(), ...localMap.keys()])];
  return allIds.map((id) => {
    const orca = orcaMap.get(id);
    const local = localMap.get(id);
    const detectedByOrca = Boolean(orca);
    const installedLocally = Boolean(local?.installedLocally);
    let status = local?.status || 'not_installed';
    if (detectedByOrca && status === 'not_installed') {
      status = 'ready';
    }
    return {
      id,
      name: orca?.name || local?.name || id,
      role: local?.role || 'agent',
      detectedByOrca,
      isDefault: Boolean(orca?.default),
      installedLocally,
      execPath: local?.execPath || '',
      version: local?.version || '',
      status,
      installHint: local?.installHint || '',
      loginHint: local?.loginHint || '',
    };
  });
}

export function detectAgentHub(repoRoot, mcpList = []) {
  const hubServerPath = repoRoot ? join(repoRoot, 'agent-hub', 'hub_server.py') : '';
  const hubMcpPath = repoRoot ? join(repoRoot, 'agent-hub', 'hub_mcp.py') : '';
  const present = Boolean(hubServerPath && existsSync(hubServerPath) && existsSync(hubMcpPath));
  const registeredInOrcaMcp = Array.isArray(mcpList)
    ? mcpList.some((m) => String(m?.name || m?.id || '').toLowerCase() === 'agent_hub')
    : false;
  return {
    present,
    hubServerPath: present ? hubServerPath : '',
    hubMcpPath: present ? hubMcpPath : '',
    registeredInOrcaMcp,
    startCommand: 'python agent-hub/hub_server.py',
    registerCommand: 'python agent-hub/register_agents.py --apply',
  };
}
