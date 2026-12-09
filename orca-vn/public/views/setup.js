function buildYamlFromSelections(setup) {
  const baseYaml =
    setup.mode === 'full'
      ? setup.analysis?.recommendations?.full?.yamlText || ''
      : setup.analysis?.recommendations?.lite?.yamlText || '';

  // Strip any existing worktree: section and rebuild cleanly from checked sharedDirectories
  const lines = baseYaml.split(/\r?\n/);
  const kept = [];
  let skipWorktree = false;
  for (const line of lines) {
    if (/^worktree\s*:/.test(line)) {
      skipWorktree = true;
      continue;
    }
    if (skipWorktree) {
      if (line.trim() === '' || /^\s+/.test(line)) {
        continue;
      }
      skipWorktree = false;
    }
    kept.push(line);
  }
  while (kept.length > 0 && kept[kept.length - 1].trim() === '') {
    kept.pop();
  }
  if (setup.selectedShared.length > 0) {
    kept.push('worktree:');
    kept.push('  sharedDirectories:');
    for (const dir of setup.selectedShared) {
      kept.push(`    - ${dir}`);
    }
  }
  return (kept.length ? kept.join('\n') : '# Cấu hình Orca') + '\n';
}

function buildIncludeFromSelections(setup) {
  const header = [
    '# Các file cấu hình nhỏ được copy riêng sang mỗi worktree mới',
    '# Tuyệt đối KHÔNG đưa node_modules hay .venv vào đây (hãy chia sẻ qua orca.yaml)',
  ];
  return [...header, ...setup.selectedInclude].join('\n') + '\n';
}

export function renderSetupView(root, ctx) {
  const { state, api, escapeHtml, formatBytes, showToast, copyText, refreshOverview } = ctx;
  const ov = state.overview || {};
  const setup = state.setup;
  const repos = Array.isArray(ov.repos) ? ov.repos : [];
  const recent = ov.config?.recentProjects || [];
  const quickPaths = [...new Set([...repos.map((r) => r.path), ...recent, ov.repoRoot].filter(Boolean))];
  const analysis = setup.analysis;
  const validation = setup.validation;
  const agentHub = ov.agentHub;
  const orcaConnected = ov.orcaStatus?.state === 'connected';

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Setup Môi trường làm việc (1 chạm)</h1>
        <p class="page-desc">Tự phân tích dự án, nối thư mục thư viện để tiết kiệm hàng trăm MB trên mỗi worktree, kiểm lỗi chuẩn Orca và sao lưu .bak trước khi lưu.</p>
      </div>
    </div>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">1. Chọn dự án & phân tích</h2>
          <p class="panel-sub">Nhập đường dẫn thư mục gốc dự án hoặc chọn nhanh bên dưới.</p>
        </div>
      </div>

      ${
        quickPaths.length > 0
          ? `<div class="preset-strip">
              ${quickPaths
                .map(
                  (p) =>
                    `<button type="button" class="preset-chip ${setup.projectPath === p ? 'active' : ''}" data-pick-path="${escapeHtml(p)}">${escapeHtml(
                      p.split(/[\\/]/).filter(Boolean).pop() || p
                    )}</button>`
                )
                .join('')}
            </div>`
          : ''
      }

      <form id="analyze-form" class="row-wrap">
        <input
          id="setup-project-path"
          class="input"
          style="flex: 1 1 320px;"
          type="text"
          value="${escapeHtml(setup.projectPath)}"
          placeholder="D:\\Projects\\MyApp hoặc /home/user/project"
          required
        />
        <select id="setup-target-os" class="select select-sm" style="width: auto;">
          <option value="win32" ${setup.targetOs === 'win32' ? 'selected' : ''}>Script Windows (.cmd)</option>
          <option value="posix" ${setup.targetOs === 'posix' ? 'selected' : ''}>Script Mac / Linux (Bash)</option>
        </select>
        <button id="btn-analyze-project" class="btn btn-primary" type="submit">Phân tích dự án</button>
      </form>
    </section>

    ${
      analysis
        ? `
      <section class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">2. Kết quả phân tích: ${escapeHtml(analysis.projectName)}</h2>
            <p class="panel-sub mono">${escapeHtml(analysis.projectPath)}</p>
          </div>
          <div class="row-wrap">
            <span class="badge ${analysis.isGitRepo ? 'badge-ok' : 'badge-warn'}">${
              analysis.isGitRepo ? `Git (${escapeHtml(analysis.defaultBaseRef || analysis.currentBranch || 'main')})` : 'Chưa khởi tạo Git'
            }</span>
            ${(analysis.stacks || []).map((s) => `<span class="badge badge-accent">${escapeHtml(s)}</span>`).join('')}
            <span class="badge badge-ok">Tiết kiệm ~${formatBytes(analysis.estimatedSavedBytesPerWorktree)} / worktree</span>
          </div>
        </div>

        <div class="row-wrap" style="margin-bottom: 14px;">
          <span class="field-label">Chế độ tối ưu:</span>
          <button type="button" id="btn-mode-lite" class="preset-chip ${setup.mode === 'lite' ? 'active' : ''}">
            Siêu nhẹ (khuyên dùng — nối thư viện có sẵn, không mở thừa tab)
          </button>
          <button type="button" id="btn-mode-full" class="preset-chip ${setup.mode === 'full' ? 'active' : ''}">
            Đầy đủ (chờ cài gói + mở sẵn tab Git status)
          </button>
        </div>

        <div class="grid-2" style="margin-bottom: 14px;">
          <div class="stack-sm">
            <strong class="field-label">Thư mục thư viện dùng chung (sharedDirectories — 0 MB)</strong>
            ${
              analysis.heavyDirs.length === 0
                ? '<div class="muted">Không thấy thư mục nặng (node_modules, .venv, .cache...) đang tồn tại ở gốc.</div>'
                : analysis.heavyDirs
                    .map(
                      (d) => `
                    <div class="check-item">
                      <label>
                        <input type="checkbox" data-shared-dir="${escapeHtml(d.path)}" ${
                          setup.selectedShared.includes(d.path) ? 'checked' : ''
                        } />
                        <span class="mono">${escapeHtml(d.path)}</span>
                      </label>
                      <div class="row-wrap">
                        <span class="badge">${formatBytes(d.estimatedBytes)}</span>
                        <span class="badge ${d.gitignored ? 'badge-ok' : 'badge-warn'}">${
                          d.gitignored ? 'gitignored' : 'chưa ignore'
                        }</span>
                      </div>
                    </div>`
                    )
                    .join('')
            }
          </div>

          <div class="stack-sm">
            <strong class="field-label">Tệp cấu hình copy sang mỗi worktree (.worktreeinclude)</strong>
            ${
              analysis.envFiles.length === 0
                ? '<div class="muted">Không thấy tệp .env* ở thư mục gốc.</div>'
                : analysis.envFiles
                    .map(
                      (f) => `
                    <div class="check-item">
                      <label>
                        <input type="checkbox" data-include-file="${escapeHtml(f.path)}" ${
                          setup.selectedInclude.includes(f.path) ? 'checked' : ''
                        } />
                        <span class="mono">${escapeHtml(f.path)}</span>
                      </label>
                      <div class="row-wrap">
                        <span class="badge">${formatBytes(f.sizeBytes)}</span>
                        <span class="badge ${f.gitignored ? 'badge-ok' : 'badge-warn'}">${
                          f.isExample ? 'file mẫu' : f.gitignored ? 'gitignored' : 'chưa ignore'
                        }</span>
                      </div>
                    </div>`
                    )
                    .join('')
            }
          </div>
        </div>

        <div class="grid-2" style="margin-bottom: 12px;">
          <label class="field">
            <span class="field-label">Nội dung orca.yaml ${analysis.existingOrcaYaml ? '<span class="badge badge-warn">Đã có file — sẽ sao lưu .bak</span>' : ''}</span>
            <textarea id="editor-yaml" class="textarea code-editor">${escapeHtml(setup.yamlText)}</textarea>
          </label>
          <label class="field">
            <span class="field-label">Nội dung .worktreeinclude ${analysis.existingWorktreeInclude ? '<span class="badge badge-warn">Đã có file — sẽ sao lưu .bak</span>' : ''}</span>
            <textarea id="editor-include" class="textarea code-editor">${escapeHtml(setup.includeText)}</textarea>
          </label>
        </div>

        ${
          validation
            ? `<div class="alert-list" style="margin-bottom: 12px;">
                ${
                  validation.valid
                    ? '<div class="alert-item ok">Cấu hình hợp lệ theo đúng quy chuẩn parser của Orca.</div>'
                    : ''
                }
                ${(validation.errors || []).map((e) => `<div class="alert-item err">${escapeHtml(e)}</div>`).join('')}
                ${(validation.warnings || []).map((w) => `<div class="alert-item warn">${escapeHtml(w)}</div>`).join('')}
              </div>`
            : ''
        }

        <div class="row-wrap">
          <button id="btn-validate-setup" class="btn btn-secondary" type="button">Kiểm tra hợp lệ</button>
          <button id="btn-apply-setup" class="btn btn-primary" type="button">Lưu vào dự án (tạo .bak)</button>
          <button id="btn-add-repo-orca" class="btn btn-secondary" type="button" ${!orcaConnected ? 'disabled' : ''}>
            Thêm dự án này vào Orca
          </button>
        </div>
      </section>
    `
        : ''
    }

    ${
      agentHub?.present
        ? `<section class="panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Kết hợp bộ nhớ chung Agent Hub (có sẵn trong repo)</h2>
                <p class="panel-sub">Chia sẻ ngữ cảnh Obsidian + Graphify giữa Claude, Codex, Cursor, Gemini qua MCP.</p>
              </div>
              <span class="badge ${agentHub.registeredInOrcaMcp ? 'badge-ok' : 'badge-warn'}">
                ${agentHub.registeredInOrcaMcp ? 'Đã thấy MCP agent_hub trong Orca' : 'Chưa đăng ký MCP trong Orca'}
              </span>
            </div>
            <div class="row-wrap">
              <button class="btn btn-secondary btn-sm" data-copy-hub="${escapeHtml(agentHub.registerCommand)}" type="button">
                Copy lệnh đăng ký MCP (${escapeHtml(agentHub.registerCommand)})
              </button>
              <button class="btn btn-secondary btn-sm" data-copy-hub="${escapeHtml(agentHub.startCommand)}" type="button">
                Copy lệnh mở phòng chat Agent Hub
              </button>
            </div>
          </section>`
        : ''
    }
  `;

  for (const btn of root.querySelectorAll('[data-pick-path]')) {
    btn.addEventListener('click', () => {
      setup.projectPath = btn.dataset.pickPath;
      const input = root.querySelector('#setup-project-path');
      if (input) input.value = setup.projectPath;
    });
  }

  root.querySelector('#setup-target-os')?.addEventListener('change', (e) => {
    setup.targetOs = e.target.value;
  });

  root.querySelector('#analyze-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const projectPath = root.querySelector('#setup-project-path')?.value.trim() || '';
    const targetOs = root.querySelector('#setup-target-os')?.value || setup.targetOs;
    setup.projectPath = projectPath;
    setup.targetOs = targetOs;
    const btn = root.querySelector('#btn-analyze-project');
    if (btn) btn.disabled = true;
    try {
      const res = await api('/api/setup/analyze', {
        method: 'POST',
        body: { projectPath, targetOs },
      });
      const a = res.analysis;
      setup.analysis = a;
      setup.selectedShared = a.heavyDirs.filter((d) => d.recommended).map((d) => d.path);
      setup.selectedInclude = a.envFiles.filter((f) => f.recommended).map((f) => f.path);
      setup.yamlText = buildYamlFromSelections(setup);
      setup.includeText = buildIncludeFromSelections(setup);
      const valRes = await api('/api/setup/validate', {
        method: 'POST',
        body: {
          projectPath: a.projectPath,
          yamlText: setup.yamlText,
          includeText: setup.includeText,
        },
      });
      setup.validation = valRes.validation;
      showToast('Đã phân tích xong cấu trúc dự án!', 'ok');
      renderSetupView(root, ctx);
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  const switchMode = async (mode) => {
    setup.mode = mode;
    setup.yamlText = buildYamlFromSelections(setup);
    const valRes = await api('/api/setup/validate', {
      method: 'POST',
      body: {
        projectPath: setup.analysis.projectPath,
        yamlText: setup.yamlText,
        includeText: setup.includeText,
      },
    }).catch(() => null);
    if (valRes) setup.validation = valRes.validation;
    renderSetupView(root, ctx);
  };

  root.querySelector('#btn-mode-lite')?.addEventListener('click', () => switchMode('lite'));
  root.querySelector('#btn-mode-full')?.addEventListener('click', () => switchMode('full'));

  for (const cb of root.querySelectorAll('[data-shared-dir]')) {
    cb.addEventListener('change', () => {
      const val = cb.dataset.sharedDir;
      if (cb.checked && !setup.selectedShared.includes(val)) {
        setup.selectedShared.push(val);
      } else if (!cb.checked) {
        setup.selectedShared = setup.selectedShared.filter((x) => x !== val);
      }
      setup.yamlText = buildYamlFromSelections(setup);
      const editor = root.querySelector('#editor-yaml');
      if (editor) editor.value = setup.yamlText;
    });
  }

  for (const cb of root.querySelectorAll('[data-include-file]')) {
    cb.addEventListener('change', () => {
      const val = cb.dataset.includeFile;
      if (cb.checked && !setup.selectedInclude.includes(val)) {
        setup.selectedInclude.push(val);
      } else if (!cb.checked) {
        setup.selectedInclude = setup.selectedInclude.filter((x) => x !== val);
      }
      setup.includeText = buildIncludeFromSelections(setup);
      const editor = root.querySelector('#editor-include');
      if (editor) editor.value = setup.includeText;
    });
  }

  root.querySelector('#editor-yaml')?.addEventListener('input', (e) => {
    setup.yamlText = e.target.value;
  });
  root.querySelector('#editor-include')?.addEventListener('input', (e) => {
    setup.includeText = e.target.value;
  });

  root.querySelector('#btn-validate-setup')?.addEventListener('click', async () => {
    setup.yamlText = root.querySelector('#editor-yaml')?.value || '';
    setup.includeText = root.querySelector('#editor-include')?.value || '';
    try {
      const res = await api('/api/setup/validate', {
        method: 'POST',
        body: {
          projectPath: analysis.projectPath,
          yamlText: setup.yamlText,
          includeText: setup.includeText,
        },
      });
      setup.validation = res.validation;
      showToast(res.validation.valid ? 'Cấu hình hợp lệ!' : 'Phát hiện lỗi trong cấu hình.', res.validation.valid ? 'ok' : 'err');
      renderSetupView(root, ctx);
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  root.querySelector('#btn-apply-setup')?.addEventListener('click', async () => {
    setup.yamlText = root.querySelector('#editor-yaml')?.value || '';
    setup.includeText = root.querySelector('#editor-include')?.value || '';
    try {
      const res = await api('/api/setup/apply', {
        method: 'POST',
        body: {
          projectPath: analysis.projectPath,
          yamlText: setup.yamlText,
          includeText: setup.includeText,
          createBackup: true,
        },
      });
      setup.validation = res.validation;
      const bakNote = res.backups?.length ? ` (đã sao lưu ${res.backups.length} file .bak)` : '';
      showToast(`Đã lưu cấu hình vào dự án${bakNote}!`, 'ok');
      renderSetupView(root, ctx);
    } catch (err) {
      if (err.validation) setup.validation = err.validation;
      showToast(err.message, 'err');
      renderSetupView(root, ctx);
    }
  });

  root.querySelector('#btn-add-repo-orca')?.addEventListener('click', async () => {
    try {
      await api('/api/repos/add', {
        method: 'POST',
        body: {
          projectPath: analysis.projectPath,
          kind: analysis.isGitRepo ? 'git' : 'folder',
        },
      });
      showToast('Đã đăng ký dự án vào Orca!', 'ok');
      await refreshOverview();
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  for (const btn of root.querySelectorAll('[data-copy-hub]')) {
    btn.addEventListener('click', () => {
      copyText(btn.dataset.copyHub, 'Đã sao chép lệnh Agent Hub');
    });
  }
}
