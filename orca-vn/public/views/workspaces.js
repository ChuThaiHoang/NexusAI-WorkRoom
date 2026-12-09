export function renderWorkspacesView(root, ctx) {
  const { state, api, escapeHtml, showToast, openConfirm, refreshOverview, switchTab, setSelectedSetupProject } = ctx;
  const ov = state.overview || {};
  const repos = Array.isArray(ov.repos) ? ov.repos : [];
  const worktrees = Array.isArray(ov.worktrees) ? ov.worktrees : [];
  const agents = Array.isArray(ov.runningAgents) ? ov.runningAgents : [];
  const ports = Array.isArray(ov.ports) ? ov.ports : [];
  const presets = ov.config?.presets || [];
  const orcaConnected = ov.orcaStatus?.state === 'connected';

  const installedAgents = (state.modelsData?.agents || []).filter(
    (a) => a.role === 'agent' && (a.detectedByOrca || a.installedLocally)
  );
  const agentOptions =
    installedAgents.length > 0
      ? installedAgents
      : [
          { id: 'claude', name: 'Claude Code' },
          { id: 'codex', name: 'Codex CLI' },
          { id: 'gemini', name: 'Gemini CLI' },
          { id: 'opencode', name: 'OpenCode' },
        ];

  const draft = state.taskDraft;
  const cachedModels = state.agentCatalogCache[draft.agent] || [];

  const statusBadge = (status) => {
    const s = String(status || '').toLowerCase();
    if (s === 'working' || s === 'in_progress' || s === 'running') {
      return '<span class="badge badge-accent">Đang chạy</span>';
    }
    if (s === 'done' || s === 'idle' || s === 'completed') {
      return '<span class="badge badge-ok">Xong</span>';
    }
    if (s === 'waiting' || s === 'needs_input') {
      return '<span class="badge badge-warn">Chờ bạn trả lời</span>';
    }
    return `<span class="badge">${escapeHtml(status || 'Mở')}</span>`;
  };

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Công việc & Worktree</h1>
        <p class="page-desc">Tạo nhánh làm việc riêng cho từng tác vụ, chạy song song nhiều AI và nhắn tiếp gọn nhẹ.</p>
      </div>
      <div class="row-wrap">
        <button id="btn-go-setup" class="btn btn-secondary btn-sm" type="button">Setup dự án mới</button>
        <button id="btn-go-models" class="btn btn-secondary btn-sm" type="button">Cài đặt Model</button>
      </div>
    </div>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Tạo việc nhanh (1 chạm)</h2>
          <p class="panel-sub">Chọn nhanh Preset Model hoặc tự chọn dự án, AI và yêu cầu.</p>
        </div>
      </div>

      ${
        presets.length > 0
          ? `<div class="preset-strip" role="group" aria-label="Preset Model">
              ${presets
                .map(
                  (p) => `
                  <button
                    type="button"
                    class="preset-chip ${draft.presetId === p.id ? 'active' : ''}"
                    data-preset-id="${escapeHtml(p.id)}"
                    title="${escapeHtml(p.notes || '')}"
                  >
                    <span>${escapeHtml(p.name)}</span>
                    <span class="muted mono">${escapeHtml(p.type === 'provider' ? p.model || 'API/Ollama' : p.agent || '')}</span>
                  </button>`
                )
                .join('')}
            </div>`
          : ''
      }

      ${
        repos.length === 0
          ? `<div class="alert-item warn" style="margin-bottom: 12px;">
              ${
                orcaConnected
                  ? 'Orca chưa có dự án nào được đăng ký. Hãy bấm <strong>Setup dự án mới</strong> (hoặc mở tab Setup Môi trường) để tối ưu và thêm dự án vào Orca.'
                  : 'Chưa kết nối được Orca runtime. Bạn có thể cấu hình sẵn môi trường ở tab <strong>Setup Môi trường</strong> hoặc bấm <strong>Mở Orca</strong> ở góc trên.'
              }
            </div>`
          : ''
      }

      <form id="create-task-form" class="stack-md">
        <div class="grid-3">
          <label class="field">
            <span class="field-label">Dự án</span>
            <select id="task-repo" class="select">
              ${
                repos.length
                  ? repos
                      .map(
                        (r) =>
                          `<option value="${escapeHtml(`id:${r.id}`)}" ${
                            draft.repo === `id:${r.id}` ? 'selected' : ''
                          }>${escapeHtml(r.name || r.path)}</option>`
                      )
                      .join('')
                  : '<option value="">(Chưa có dự án trong Orca)</option>'
              }
            </select>
          </label>

          <label class="field">
            <span class="field-label">Agent chạy việc</span>
            <select id="task-agent" class="select">
              ${agentOptions
                .map(
                  (a) =>
                    `<option value="${escapeHtml(a.id)}" ${draft.agent === a.id ? 'selected' : ''}>${escapeHtml(
                      a.name || a.id
                    )}</option>`
                )
                .join('')}
            </select>
          </label>

          <label class="field">
            <span class="field-label">Tên việc / worktree (để trống Orca tự đặt)</span>
            <input id="task-name" class="input" type="text" value="${escapeHtml(draft.name)}" placeholder="Ví dụ: sua-dang-nhap" />
          </label>
        </div>

        <div class="grid-4">
          <label class="field">
            <span class="field-label">Model (tuỳ chọn)</span>
            <input
              id="task-model"
              class="input input-sm"
              type="text"
              list="task-model-list"
              value="${escapeHtml(draft.model)}"
              placeholder="Mặc định của agent"
            />
            <datalist id="task-model-list">
              ${cachedModels.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label || m.id)}</option>`).join('')}
            </datalist>
          </label>

          <label class="field">
            <span class="field-label">Mức suy luận (khi chọn Model)</span>
            <select id="task-effort" class="select select-sm">
              <option value="" ${!draft.effort ? 'selected' : ''}>Mặc định</option>
              <option value="low" ${draft.effort === 'low' ? 'selected' : ''}>Nhanh (low)</option>
              <option value="medium" ${draft.effort === 'medium' ? 'selected' : ''}>Cân bằng (medium)</option>
              <option value="high" ${draft.effort === 'high' ? 'selected' : ''}>Kỹ (high)</option>
            </select>
          </label>

          <label class="field">
            <span class="field-label">Giao diện trong Orca</span>
            <select id="task-surface" class="select select-sm">
              <option value="chat" ${draft.surface === 'chat' ? 'selected' : ''}>Chat dễ đọc</option>
              <option value="terminal" ${draft.surface === 'terminal' ? 'selected' : ''}>Terminal CLI gốc</option>
            </select>
          </label>

          <label class="field">
            <span class="field-label">Chạy script setup</span>
            <select id="task-setup" class="select select-sm">
              <option value="inherit" ${draft.setup === 'inherit' ? 'selected' : ''}>Theo cấu hình dự án</option>
              <option value="run" ${draft.setup === 'run' ? 'selected' : ''}>Luôn chạy setup</option>
              <option value="skip" ${draft.setup === 'skip' ? 'selected' : ''}>Bỏ qua (nhanh hơn)</option>
            </select>
          </label>
        </div>

        <label class="field">
          <span class="field-label">Yêu cầu gửi cho AI</span>
          <textarea
            id="task-prompt"
            class="textarea"
            placeholder="Mô tả ngắn gọn điều bạn muốn AI làm trên worktree mới..."
          >${escapeHtml(draft.prompt)}</textarea>
        </label>

        <div class="row-wrap">
          <button id="btn-create-worktree" class="btn btn-primary" type="submit" ${!orcaConnected || repos.length === 0 ? 'disabled' : ''}>
            Tạo Worktree & Chạy Agent
          </button>
          <button id="btn-load-models-inline" class="btn btn-secondary btn-sm" type="button" ${!orcaConnected ? 'disabled' : ''}>
            Tải gợi ý model cho ${escapeHtml(draft.agent)}
          </button>
        </div>
      </form>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Worktree đang có (${worktrees.length})</h2>
          <p class="panel-sub">Mỗi worktree là một nhánh độc lập. Đóng terminal khi xong việc để trả lại RAM ngay.</p>
        </div>
      </div>

      ${
        worktrees.length === 0
          ? `<div class="empty-state">Chưa có worktree nào đang mở trong Orca.</div>`
          : `<div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Tên việc</th>
                    <th>Dự án / Nhánh</th>
                    <th>Trạng thái</th>
                    <th>Terminal</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  ${worktrees
                    .map(
                      (w) => `
                    <tr>
                      <td>
                        <strong>${escapeHtml(w.name || w.id)}</strong>
                        ${w.unread ? '<span class="badge badge-accent">Mới</span>' : ''}
                        <div class="muted mono">${escapeHtml(w.path || '')}</div>
                      </td>
                      <td>
                        <div>${escapeHtml(w.repoName || '')}</div>
                        <div class="muted mono" style="white-space: nowrap;">${escapeHtml(w.branch || '')}</div>
                      </td>
                      <td>${statusBadge(w.status)}</td>
                      <td>${Number(w.terminalCount ?? 0)}</td>
                      <td>
                        <div class="row-wrap">
                          <button class="btn btn-secondary btn-sm" data-wt-activate="${escapeHtml(`id:${w.id}`)}" type="button">Mở trong Orca</button>
                          <button class="btn btn-secondary btn-sm" data-wt-diff="${escapeHtml(`id:${w.id}`)}" type="button">Xem file sửa</button>
                          <button class="btn btn-secondary btn-sm" data-wt-close-term="${escapeHtml(`id:${w.id}`)}" type="button">Đóng terminal</button>
                          <button class="btn btn-danger btn-sm" data-wt-remove="${escapeHtml(`id:${w.id}`)}" data-wt-name="${escapeHtml(w.name || w.id)}" type="button">Xóa</button>
                        </div>
                      </td>
                    </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </section>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Phiên Agent đang hoạt động (${agents.length})</h2>
          <p class="panel-sub">Xem nhanh câu trả lời mới nhất hoặc nhắn tiếp chỉ thị mà không cần mở cửa sổ nặng.</p>
        </div>
      </div>

      ${
        agents.length === 0
          ? `<div class="empty-state">Chưa có phiên agent nào đang chạy.</div>`
          : `<div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Agent / Model</th>
                    <th>Worktree</th>
                    <th>Trạng thái</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  ${agents
                    .map(
                      (a) => `
                    <tr>
                      <td>
                        <strong>${escapeHtml(a.agent || 'agent')}</strong>
                        <span class="muted mono">${escapeHtml(a.model || '')}</span>
                        <div class="muted">${escapeHtml(a.title || a.id)}</div>
                      </td>
                      <td>
                        <div>${escapeHtml(a.worktreeName || '')}</div>
                        <div class="muted mono">${escapeHtml(a.branch || '')}</div>
                      </td>
                      <td>${statusBadge(a.state)}</td>
                      <td>
                        <button class="btn btn-primary btn-sm" data-agent-read="${escapeHtml(a.id)}" data-agent-title="${escapeHtml(a.title || a.agent || a.id)}" type="button">
                          Đọc & Nhắn tiếp
                        </button>
                      </td>
                    </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }

      ${
        state.activeReader
          ? `<div class="panel" style="margin-top: 14px; margin-bottom: 0; background: var(--surface-subtle);">
              <div class="panel-header">
                <div>
                  <h3 class="panel-title">Hội thoại: ${escapeHtml(state.activeReader.title || state.activeReader.id)}</h3>
                  <p class="panel-sub mono">${escapeHtml(state.activeReader.id)}</p>
                </div>
                <button id="btn-close-reader" class="btn btn-ghost btn-sm" type="button">Đóng khung đọc</button>
              </div>
              <div class="chat-box">
                ${
                  (state.activeReader.data?.messages || []).length === 0
                    ? '<div class="muted">Chưa có lịch sử hội thoại.</div>'
                    : (state.activeReader.data?.messages || [])
                        .map(
                          (m) => `
                        <div class="chat-msg ${m.role === 'user' ? 'user' : 'assistant'}">
                          <div class="chat-role">${m.role === 'user' ? 'Bạn' : 'Agent'}</div>
                          <div class="chat-text">${escapeHtml(m.text || m.content || '')}</div>
                        </div>`
                        )
                        .join('')
                }
              </div>
              <form id="agent-reply-form" class="row-wrap" style="margin-top: 10px;">
                <input id="agent-reply-input" class="input" style="flex: 1 1 260px;" type="text" placeholder="Nhắn tiếp cho agent..." required />
                <button class="btn btn-primary" type="submit">Gửi tin</button>
              </form>
            </div>`
          : ''
      }
    </section>

    ${
      ports.length > 0
        ? `<section class="panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Cổng web đang mở từ Orca</h2>
                <p class="panel-sub">Các dev server được phát hiện trong các worktree.</p>
              </div>
            </div>
            <div class="row-wrap">
              ${ports
                .map(
                  (p) =>
                    `<a class="badge badge-accent" href="${escapeHtml(p.advertisedUrl || `http://${p.connectHost || '127.0.0.1'}:${p.port}`)}" target="_blank" rel="noopener noreferrer">
                      :${escapeHtml(p.port)} (${escapeHtml(p.worktreeName || p.processName || 'app')})
                    </a>`
                )
                .join('')}
            </div>
          </section>`
        : ''
    }
  `;

  // Event bindings
  root.querySelector('#btn-go-setup')?.addEventListener('click', () => {
    setSelectedSetupProject(ov.repoRoot || '');
  });
  root.querySelector('#btn-go-models')?.addEventListener('click', () => {
    switchTab('models');
  });

  for (const btn of root.querySelectorAll('[data-preset-id]')) {
    btn.addEventListener('click', () => {
      const preset = presets.find((p) => p.id === btn.dataset.presetId);
      if (!preset) return;
      if (preset.type === 'provider') {
        state.quickChat.providerId = preset.providerId || 'local-ollama';
        state.quickChat.model = preset.model || state.quickChat.model;
        showToast(`Preset "${preset.name}" dùng Chat nhanh API/Ollama — đang mở tab Cài đặt Model / AI.`, 'ok');
        switchTab('models');
        return;
      }
      draft.presetId = preset.id;
      if (preset.agent) draft.agent = preset.agent;
      draft.model = preset.model || '';
      draft.effort = preset.effort || '';
      draft.surface = preset.surface || 'chat';
      renderWorkspacesView(root, ctx);
    });
  }

  const syncDraft = () => {
    draft.repo = root.querySelector('#task-repo')?.value || '';
    draft.agent = root.querySelector('#task-agent')?.value || 'claude';
    draft.name = root.querySelector('#task-name')?.value || '';
    draft.model = root.querySelector('#task-model')?.value || '';
    draft.effort = root.querySelector('#task-effort')?.value || '';
    draft.surface = root.querySelector('#task-surface')?.value || 'chat';
    draft.setup = root.querySelector('#task-setup')?.value || 'inherit';
    draft.prompt = root.querySelector('#task-prompt')?.value || '';
  };

  for (const id of ['#task-repo', '#task-agent', '#task-name', '#task-model', '#task-effort', '#task-surface', '#task-setup', '#task-prompt']) {
    root.querySelector(id)?.addEventListener('change', syncDraft);
    root.querySelector(id)?.addEventListener('input', syncDraft);
  }

  root.querySelector('#btn-load-models-inline')?.addEventListener('click', async () => {
    syncDraft();
    try {
      const res = await api(`/api/models/catalog?agent=${encodeURIComponent(draft.agent)}`);
      state.agentCatalogCache[draft.agent] = res.models || [];
      showToast(`Đã tải ${(res.models || []).length} model cho ${draft.agent}.`, 'ok');
      renderWorkspacesView(root, ctx);
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  root.querySelector('#create-task-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    syncDraft();
    const btn = root.querySelector('#btn-create-worktree');
    if (btn) btn.disabled = true;
    try {
      await api('/api/worktrees/create', {
        method: 'POST',
        body: {
          repo: draft.repo,
          name: draft.name,
          agent: draft.agent,
          model: draft.model,
          effort: draft.model ? draft.effort : '',
          surface: draft.surface,
          setup: draft.setup,
          prompt: draft.prompt,
        },
      });
      draft.name = '';
      draft.prompt = '';
      showToast('Đã tạo worktree mới và khởi chạy agent!', 'ok');
      await refreshOverview();
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  for (const btn of root.querySelectorAll('[data-wt-activate]')) {
    btn.addEventListener('click', async () => {
      try {
        await api('/api/worktrees/activate', {
          method: 'POST',
          body: { selector: btn.dataset.wtActivate },
        });
        showToast('Đã chuyển sang worktree trong cửa sổ Orca.', 'ok');
      } catch (err) {
        showToast(err.message, 'err');
      }
    });
  }

  for (const btn of root.querySelectorAll('[data-wt-diff]')) {
    btn.addEventListener('click', async () => {
      try {
        await api('/api/files/open-changed', {
          method: 'POST',
          body: { worktree: btn.dataset.wtDiff },
        });
        showToast('Đã mở các file thay đổi trong Orca.', 'ok');
      } catch (err) {
        showToast(err.message, 'err');
      }
    });
  }

  for (const btn of root.querySelectorAll('[data-wt-close-term]')) {
    btn.addEventListener('click', async () => {
      try {
        await api('/api/resources/close-terminals', {
          method: 'POST',
          body: { selector: btn.dataset.wtCloseTerm },
        });
        showToast('Đã đóng toàn bộ terminal để giải phóng RAM (code vẫn giữ nguyên).', 'ok');
        await refreshOverview();
      } catch (err) {
        showToast(err.message, 'err');
      }
    });
  }

  for (const btn of root.querySelectorAll('[data-wt-remove]')) {
    btn.addEventListener('click', async () => {
      const ok = await openConfirm(
        'Xóa worktree',
        `Bạn có chắc muốn xóa worktree "${btn.dataset.wtName}"? Thao tác này sẽ gỡ thư mục worktree trong Orca.`,
        'Xóa worktree'
      );
      if (!ok) return;
      try {
        await api('/api/worktrees/remove', {
          method: 'POST',
          body: { selector: btn.dataset.wtRemove, confirm: true },
        });
        showToast(`Đã xóa worktree "${btn.dataset.wtName}".`, 'ok');
        await refreshOverview();
      } catch (err) {
        showToast(err.message, 'err');
      }
    });
  }

  for (const btn of root.querySelectorAll('[data-agent-read]')) {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.agentRead;
      const title = btn.dataset.agentTitle;
      try {
        const res = await api(`/api/agents/read?id=${encodeURIComponent(id)}&limit=20`);
        state.activeReader = { id, title, data: res.data };
        renderWorkspacesView(root, ctx);
      } catch (err) {
        showToast(err.message, 'err');
      }
    });
  }

  root.querySelector('#btn-close-reader')?.addEventListener('click', () => {
    state.activeReader = null;
    renderWorkspacesView(root, ctx);
  });

  root.querySelector('#agent-reply-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = root.querySelector('#agent-reply-input');
    const text = input?.value.trim() || '';
    if (!text || !state.activeReader) return;
    try {
      await api('/api/agents/send', {
        method: 'POST',
        body: { id: state.activeReader.id, text },
      });
      const res = await api(`/api/agents/read?id=${encodeURIComponent(state.activeReader.id)}&limit=20`);
      state.activeReader.data = res.data;
      showToast('Đã gửi tin nhắn tới agent.', 'ok');
      renderWorkspacesView(root, ctx);
    } catch (err) {
      showToast(err.message, 'err');
    }
  });
}
