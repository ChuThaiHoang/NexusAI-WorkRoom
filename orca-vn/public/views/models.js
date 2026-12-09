export function renderModelsView(root, ctx) {
  const { state, api, escapeHtml, formatBytes, showToast, copyText, refreshModels, refreshOverview } = ctx;
  const data = state.modelsData || {};
  const agents = Array.isArray(data.agents) ? data.agents : [];
  const accounts = data.accounts || {};
  const ollama = data.ollama || { ok: false, host: state.overview?.config?.ollamaHost || 'http://127.0.0.1:11434', models: [] };
  const providers = data.config?.providers || state.overview?.config?.providers || [];
  const presets = data.config?.presets || state.overview?.config?.presets || [];
  const orcaConnected = Boolean(data.orcaConnected);

  const providerDraft = state.providerDraft;
  const presetDraft = state.presetDraft;
  const qChat = state.quickChat;

  const statusBadge = (a) => {
    if (a.detectedByOrca && a.status === 'ready') {
      return '<span class="badge badge-ok">Sẵn sàng trong Orca</span>';
    }
    if (a.status === 'ready') {
      return '<span class="badge badge-ok">Sẵn sàng trên máy</span>';
    }
    if (a.status === 'installed_check_login') {
      return '<span class="badge badge-warn">Đã cài — kiểm tra đăng nhập</span>';
    }
    return '<span class="badge">Chưa cài</span>';
  };

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Cài đặt Model & AI</h1>
        <p class="page-desc">Quản lý mọi AI CLI được Orca nhận diện, chuyển tài khoản, kết nối Ollama / API và lưu Preset Model.</p>
      </div>
      <button id="btn-rescan-models" class="btn btn-secondary btn-sm" type="button">Quét lại toàn bộ AI</button>
    </div>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">1. CLI Agent & Công cụ trên máy</h2>
          <p class="panel-sub">Tự quét từ máy kết hợp với danh sách của Orca. Nếu mới cài CLI, bấm Quét lại.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Tên công cụ</th>
              <th>Trạng thái</th>
              <th>Phiên bản</th>
              <th>Thao tác nhanh</th>
            </tr>
          </thead>
          <tbody>
            ${agents
              .map((a) => {
                const models = state.agentCatalogCache[a.id];
                return `
                  <tr>
                    <td>
                      <strong>${escapeHtml(a.name)}</strong>
                      ${a.isDefault ? '<span class="badge badge-accent">Mặc định</span>' : ''}
                      ${a.detectedByOrca ? '<span class="badge badge-ok">Orca nhận</span>' : ''}
                      ${a.execPath ? `<div class="muted mono">${escapeHtml(a.execPath)}</div>` : ''}
                    </td>
                    <td>${statusBadge(a)}</td>
                    <td class="mono">${escapeHtml(a.version || '—')}</td>
                    <td>
                      <div class="row-wrap">
                        ${
                          orcaConnected && a.detectedByOrca
                            ? `<button class="btn btn-secondary btn-sm" data-fetch-models="${escapeHtml(a.id)}" type="button">Lấy model</button>`
                            : ''
                        }
                        ${
                          !a.installedLocally && a.installHint
                            ? `<button class="btn btn-secondary btn-sm" data-copy-cmd="${escapeHtml(a.installHint)}" data-copy-label="Đã sao chép lệnh cài ${escapeHtml(a.name)}" type="button">Copy lệnh cài</button>`
                            : ''
                        }
                        ${
                          a.installedLocally && a.loginHint
                            ? `<button class="btn btn-ghost btn-sm" data-copy-cmd="${escapeHtml(a.loginHint)}" data-copy-label="Đã sao chép lệnh đăng nhập ${escapeHtml(a.name)}" type="button">Copy lệnh đăng nhập</button>`
                            : ''
                        }
                      </div>
                      ${
                        Array.isArray(models)
                          ? `<div class="row-wrap" style="margin-top: 6px;">
                              ${
                                models.length === 0
                                  ? '<span class="muted">Không có danh sách model trả về.</span>'
                                  : models
                                      .map(
                                        (m) =>
                                          `<span class="badge ${m.isDefault ? 'badge-accent' : ''} mono">${escapeHtml(
                                            m.id
                                          )}</span>`
                                      )
                                      .join('')
                              }
                            </div>`
                          : ''
                      }
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </section>

    ${
      Object.keys(accounts).length > 0
        ? `<section class="panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Tài khoản đăng nhập trong Orca</h2>
                <p class="panel-sub">Đổi tài khoản hoạt động cho phiên agent mới.</p>
              </div>
            </div>
            <div class="grid-2">
              ${Object.entries(accounts)
                .map(([agentId, list]) => {
                  const rows = Array.isArray(list) ? list : list?.accounts || [];
                  if (rows.length === 0) return '';
                  return `
                    <div class="stat-box stack-sm">
                      <strong>${escapeHtml(agentId)}</strong>
                      ${rows
                        .map((acc) => {
                          const key = acc.id || acc.email || acc.label;
                          const label = acc.email || acc.label || acc.id;
                          return `
                            <div class="row-wrap" style="justify-content: space-between;">
                              <span>${escapeHtml(label)}</span>
                              ${
                                acc.active
                                  ? '<span class="badge badge-ok">Đang dùng</span>'
                                  : `<button class="btn btn-secondary btn-sm" data-select-account-agent="${escapeHtml(
                                      agentId
                                    )}" data-select-account-id="${escapeHtml(key)}" type="button">Chọn</button>`
                              }
                            </div>
                          `;
                        })
                        .join('')}
                    </div>
                  `;
                })
                .join('')}
            </div>
          </section>`
        : ''
    }

    <div class="grid-2">
      <section class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">2. Ollama cục bộ (miễn phí, không tốn quota)</h2>
            <p class="panel-sub">${ollama.ok ? `Đang chạy tại ${escapeHtml(ollama.host)}` : escapeHtml(ollama.error || 'Chưa phát hiện Ollama đang chạy')}</p>
          </div>
          <span class="badge ${ollama.ok ? 'badge-ok' : 'badge-warn'}">${ollama.ok ? 'Đã kết nối' : 'Chưa chạy'}</span>
        </div>

        <form id="ollama-host-form" class="row-wrap" style="margin-bottom: 12px;">
          <input id="ollama-host-input" class="input input-sm" style="flex: 1 1 200px;" type="url" value="${escapeHtml(ollama.host)}" placeholder="http://127.0.0.1:11434" />
          <button class="btn btn-secondary btn-sm" type="submit">Lưu & Kiểm tra</button>
        </form>

        <div class="stack-sm" style="margin-bottom: 12px;">
          <strong style="font-size: 13px;">Model có sẵn trên máy (${(ollama.models || []).length})</strong>
          ${
            (ollama.models || []).length === 0
              ? '<div class="muted">Chưa thấy model Ollama nào. Tải một model nhẹ bên dưới (ví dụ qwen2.5:7b).</div>'
              : `<div class="row-wrap">
                  ${ollama.models
                    .map(
                      (m) =>
                        `<span class="badge mono">${escapeHtml(m.name)} (${formatBytes(m.sizeBytes)})</span>`
                    )
                    .join('')}
                </div>`
          }
        </div>

        <form id="ollama-pull-form" class="row-wrap">
          <input id="ollama-pull-input" class="input input-sm" style="flex: 1 1 180px;" type="text" placeholder="Tên model (vd: qwen2.5:7b)" required />
          <button id="btn-ollama-pull" class="btn btn-primary btn-sm" type="submit">Tải model mới</button>
        </form>
      </section>

      <section class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">3. Nhà cung cấp tương thích OpenAI / 9Router</h2>
            <p class="panel-sub">Key được lưu riêng tại ~/.orca-vn/state.json và che khi hiển thị.</p>
          </div>
        </div>

        <form id="provider-form" class="stack-sm" style="margin-bottom: 12px;">
          <div class="grid-2">
            <label class="field">
              <span class="field-label">Tên gợi nhớ</span>
              <input id="prov-name" class="input input-sm" type="text" value="${escapeHtml(providerDraft.name)}" placeholder="Ví dụ: 9Router / OpenRouter" required />
            </label>
            <label class="field">
              <span class="field-label">Loại kết nối</span>
              <select id="prov-kind" class="select select-sm">
                <option value="openai-compatible" ${providerDraft.kind === 'openai-compatible' ? 'selected' : ''}>OpenAI-compatible</option>
                <option value="ollama" ${providerDraft.kind === 'ollama' ? 'selected' : ''}>Ollama server</option>
              </select>
            </label>
          </div>
          <label class="field">
            <span class="field-label">Base URL (kết thúc bằng /v1 nếu là OpenAI-compatible)</span>
            <input id="prov-url" class="input input-sm" type="url" value="${escapeHtml(providerDraft.baseUrl)}" placeholder="https://openrouter.ai/api/v1" required />
          </label>
          <div class="grid-2">
            <label class="field">
              <span class="field-label">API Key ${providerDraft.id ? '(để trống nếu giữ key cũ)' : ''}</span>
              <input id="prov-key" class="input input-sm" type="password" value="${escapeHtml(providerDraft.apiKey)}" placeholder="sk-..." autocomplete="off" />
            </label>
            <label class="field">
              <span class="field-label">Model mặc định</span>
              <input id="prov-model" class="input input-sm" type="text" value="${escapeHtml(providerDraft.defaultModel)}" placeholder="gpt-4o-mini" />
            </label>
          </div>
          <div class="row-wrap">
            <button class="btn btn-primary btn-sm" type="submit">${providerDraft.id ? 'Cập nhật nhà cung cấp' : 'Thêm nhà cung cấp'}</button>
            ${
              providerDraft.id
                ? '<button id="btn-prov-cancel" class="btn btn-ghost btn-sm" type="button">Hủy sửa</button>'
                : ''
            }
          </div>
        </form>

        ${
          providers.length === 0
            ? '<div class="muted">Chưa lưu nhà cung cấp API nào.</div>'
            : `<div class="stack-sm">
                ${providers
                  .map(
                    (p) => `
                  <div class="check-item">
                    <div>
                      <strong>${escapeHtml(p.name)}</strong>
                      <span class="badge">${escapeHtml(p.kind)}</span>
                      ${p.hasApiKey ? `<span class="badge badge-ok mono">${escapeHtml(p.apiKeyPreview)}</span>` : '<span class="badge">Không key</span>'}
                      <div class="muted mono">${escapeHtml(p.baseUrl)}</div>
                    </div>
                    <div class="row-wrap">
                      <button class="btn btn-secondary btn-sm" data-prov-test="${escapeHtml(p.id)}" type="button">Thử</button>
                      <button class="btn btn-secondary btn-sm" data-prov-edit="${escapeHtml(p.id)}" type="button">Sửa</button>
                      <button class="btn btn-danger btn-sm" data-prov-del="${escapeHtml(p.id)}" type="button">Xóa</button>
                    </div>
                  </div>`
                  )
                  .join('')}
              </div>`
        }
      </section>
    </div>

    <div class="grid-2">
      <section class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">4. Chat nhanh (tiết kiệm quota CLI)</h2>
            <p class="panel-sub">Hỏi đáp nhanh qua Ollama cục bộ hoặc API đã lưu mà không phải mở worktree.</p>
          </div>
        </div>
        <div class="grid-2" style="margin-bottom: 10px;">
          <label class="field">
            <span class="field-label">Nguồn AI</span>
            <select id="qchat-provider" class="select select-sm">
              <option value="local-ollama" ${qChat.providerId === 'local-ollama' ? 'selected' : ''}>Ollama cục bộ (${escapeHtml(ollama.host)})</option>
              ${providers
                .map(
                  (p) =>
                    `<option value="${escapeHtml(p.id)}" ${qChat.providerId === p.id ? 'selected' : ''}>${escapeHtml(
                      p.name
                    )}</option>`
                )
                .join('')}
            </select>
          </label>
          <label class="field">
            <span class="field-label">Model</span>
            <input id="qchat-model" class="input input-sm" type="text" value="${escapeHtml(qChat.model)}" placeholder="qwen2.5:7b" />
          </label>
        </div>

        <div class="chat-box" style="margin-bottom: 10px;">
          ${
            qChat.messages.length === 0
              ? '<div class="muted">Nhập câu hỏi ngắn bên dưới để thử model ngay.</div>'
              : qChat.messages
                  .map(
                    (m) => `
                  <div class="chat-msg ${m.role === 'user' ? 'user' : 'assistant'}">
                    <div class="chat-role">${m.role === 'user' ? 'Bạn' : 'AI'}</div>
                    <div class="chat-text">${escapeHtml(m.content)}</div>
                  </div>`
                  )
                  .join('')
          }
        </div>
        <form id="qchat-form" class="row-wrap">
          <input id="qchat-input" class="input" style="flex: 1 1 220px;" type="text" placeholder="Hỏi nhanh AI..." required />
          <button id="btn-qchat-send" class="btn btn-primary btn-sm" type="submit">Gửi</button>
          ${
            qChat.messages.length > 0
              ? '<button id="btn-qchat-clear" class="btn btn-ghost btn-sm" type="button">Xóa lịch sử</button>'
              : ''
          }
        </form>
      </section>

      <section class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">5. Preset Model dùng lại (${presets.length})</h2>
            <p class="panel-sub">Hiển thị thành nút chọn 1 chạm ở tab Công việc.</p>
          </div>
        </div>
        <div class="stack-sm" style="margin-bottom: 12px;">
          ${presets
            .map(
              (p) => `
            <div class="check-item">
              <div>
                <strong>${escapeHtml(p.name)}</strong>
                <span class="badge">${p.type === 'provider' ? 'API/Ollama' : `Orca: ${escapeHtml(p.agent)}`}</span>
                ${p.model ? `<span class="badge mono">${escapeHtml(p.model)}</span>` : ''}
                ${p.notes ? `<div class="muted">${escapeHtml(p.notes)}</div>` : ''}
              </div>
              <button class="btn btn-danger btn-sm" data-preset-del="${escapeHtml(p.id)}" type="button">Xóa</button>
            </div>`
            )
            .join('')}
        </div>

        <form id="preset-form" class="stack-sm">
          <div class="grid-2">
            <label class="field">
              <span class="field-label">Tên Preset</span>
              <input id="pre-name" class="input input-sm" type="text" value="${escapeHtml(presetDraft.name)}" placeholder="Ví dụ: Sửa bug sâu" required />
            </label>
            <label class="field">
              <span class="field-label">Kiểu chạy</span>
              <select id="pre-type" class="select select-sm">
                <option value="orca-cli" ${presetDraft.type === 'orca-cli' ? 'selected' : ''}>Agent trong Orca</option>
                <option value="provider" ${presetDraft.type === 'provider' ? 'selected' : ''}>Chat nhanh API / Ollama</option>
              </select>
            </label>
          </div>
          <div class="grid-2">
            <label class="field">
              <span class="field-label">${presetDraft.type === 'provider' ? 'ID Nhà cung cấp' : 'Agent'}</span>
              <input id="pre-target" class="input input-sm" type="text" value="${escapeHtml(
                presetDraft.type === 'provider' ? presetDraft.providerId : presetDraft.agent
              )}" placeholder="${presetDraft.type === 'provider' ? 'local-ollama' : 'claude'}" />
            </label>
            <label class="field">
              <span class="field-label">Model (tuỳ chọn)</span>
              <input id="pre-model" class="input input-sm" type="text" value="${escapeHtml(presetDraft.model)}" placeholder="claude-sonnet-4-5" />
            </label>
          </div>
          <label class="field">
            <span class="field-label">Ghi chú ngắn</span>
            <input id="pre-notes" class="input input-sm" type="text" value="${escapeHtml(presetDraft.notes)}" placeholder="Dùng khi làm việc..." />
          </label>
          <button class="btn btn-secondary btn-sm" type="submit">Lưu Preset</button>
        </form>
      </section>
    </div>
  `;

  root.querySelector('#btn-rescan-models')?.addEventListener('click', async () => {
    await refreshModels();
    showToast('Đã quét lại danh sách AI trên máy.', 'ok');
  });

  for (const btn of root.querySelectorAll('[data-copy-cmd]')) {
    btn.addEventListener('click', () => {
      copyText(btn.dataset.copyCmd, btn.dataset.copyLabel || 'Đã sao chép lệnh');
    });
  }

  for (const btn of root.querySelectorAll('[data-fetch-models]')) {
    btn.addEventListener('click', async () => {
      const agent = btn.dataset.fetchModels;
      btn.disabled = true;
      try {
        const res = await api(`/api/models/catalog?agent=${encodeURIComponent(agent)}`);
        state.agentCatalogCache[agent] = res.models || [];
        renderModelsView(root, ctx);
        showToast(`Đã tải ${(res.models || []).length} model của ${agent}.`, 'ok');
      } catch (err) {
        showToast(err.message, 'err');
      } finally {
        btn.disabled = false;
      }
    });
  }

  for (const btn of root.querySelectorAll('[data-select-account-agent]')) {
    btn.addEventListener('click', async () => {
      try {
        await api('/api/accounts/select', {
          method: 'POST',
          body: {
            agent: btn.dataset.selectAccountAgent,
            account: btn.dataset.selectAccountId,
          },
        });
        showToast('Đã chuyển tài khoản trong Orca.', 'ok');
        await refreshModels();
      } catch (err) {
        showToast(err.message, 'err');
      }
    });
  }

  root.querySelector('#ollama-host-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const hostVal = root.querySelector('#ollama-host-input')?.value.trim() || '';
    try {
      await api('/api/settings', { method: 'POST', body: { ollamaHost: hostVal } });
      await refreshModels();
      showToast('Đã kiểm tra kết nối Ollama.', 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  root.querySelector('#ollama-pull-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const model = root.querySelector('#ollama-pull-input')?.value.trim() || '';
    const btn = root.querySelector('#btn-ollama-pull');
    if (btn) btn.disabled = true;
    showToast(`Đang tải model "${model}" từ Ollama... Việc này có thể mất vài phút.`, 'warn');
    try {
      await api('/api/ollama/pull', {
        method: 'POST',
        body: { host: ollama.host, model },
      });
      showToast(`Đã tải xong model "${model}"!`, 'ok');
      await refreshModels();
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  root.querySelector('#provider-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/providers', {
        method: 'POST',
        body: {
          id: providerDraft.id || undefined,
          name: root.querySelector('#prov-name')?.value.trim(),
          kind: root.querySelector('#prov-kind')?.value,
          baseUrl: root.querySelector('#prov-url')?.value.trim(),
          apiKey: root.querySelector('#prov-key')?.value,
          defaultModel: root.querySelector('#prov-model')?.value.trim(),
        },
      });
      state.providerDraft = { id: '', name: '', kind: 'openai-compatible', baseUrl: '', apiKey: '', defaultModel: '' };
      showToast('Đã lưu nhà cung cấp AI.', 'ok');
      await Promise.all([refreshModels(), refreshOverview({ silent: true })]);
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  root.querySelector('#btn-prov-cancel')?.addEventListener('click', () => {
    state.providerDraft = { id: '', name: '', kind: 'openai-compatible', baseUrl: '', apiKey: '', defaultModel: '' };
    renderModelsView(root, ctx);
  });

  for (const btn of root.querySelectorAll('[data-prov-edit]')) {
    btn.addEventListener('click', () => {
      const target = providers.find((p) => p.id === btn.dataset.provEdit);
      if (!target) return;
      state.providerDraft = {
        id: target.id,
        name: target.name,
        kind: target.kind,
        baseUrl: target.baseUrl,
        apiKey: '',
        defaultModel: target.defaultModel || '',
      };
      renderModelsView(root, ctx);
    });
  }

  for (const btn of root.querySelectorAll('[data-prov-test]')) {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await api('/api/providers/test', {
          method: 'POST',
          body: { providerId: btn.dataset.provTest },
        });
        if (res.ok) {
          showToast(`Kết nối thành công (${res.latencyMs}ms, thấy ${(res.models || []).length} model).`, 'ok');
        } else {
          showToast(res.error || 'Kết nối thất bại.', 'err');
        }
      } catch (err) {
        showToast(err.message, 'err');
      } finally {
        btn.disabled = false;
      }
    });
  }

  for (const btn of root.querySelectorAll('[data-prov-del]')) {
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/providers/${encodeURIComponent(btn.dataset.provDel)}`, { method: 'DELETE' });
        showToast('Đã xóa nhà cung cấp.', 'ok');
        await Promise.all([refreshModels(), refreshOverview({ silent: true })]);
      } catch (err) {
        showToast(err.message, 'err');
      }
    });
  }

  root.querySelector('#qchat-provider')?.addEventListener('change', (e) => {
    qChat.providerId = e.target.value;
    const found = providers.find((p) => p.id === qChat.providerId);
    if (found?.defaultModel) {
      qChat.model = found.defaultModel;
    } else if (qChat.providerId === 'local-ollama' && ollama.models?.[0]?.name) {
      qChat.model = ollama.models[0].name;
    }
    renderModelsView(root, ctx);
  });

  root.querySelector('#qchat-model')?.addEventListener('input', (e) => {
    qChat.model = e.target.value;
  });

  root.querySelector('#btn-qchat-clear')?.addEventListener('click', () => {
    qChat.messages = [];
    renderModelsView(root, ctx);
  });

  root.querySelector('#qchat-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = root.querySelector('#qchat-input');
    const content = input?.value.trim() || '';
    if (!content) return;
    qChat.model = root.querySelector('#qchat-model')?.value.trim() || qChat.model;
    qChat.messages.push({ role: 'user', content });
    renderModelsView(root, ctx);

    try {
      const res = await api('/api/chat/quick', {
        method: 'POST',
        body: {
          providerId: qChat.providerId,
          model: qChat.model,
          messages: qChat.messages,
        },
      });
      qChat.messages.push({ role: 'assistant', content: res.reply || '(trống)' });
      renderModelsView(root, ctx);
    } catch (err) {
      qChat.messages.pop();
      showToast(err.message, 'err');
      renderModelsView(root, ctx);
    }
  });

  root.querySelector('#pre-type')?.addEventListener('change', (e) => {
    presetDraft.type = e.target.value;
    renderModelsView(root, ctx);
  });

  root.querySelector('#preset-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = root.querySelector('#pre-type')?.value || 'orca-cli';
    const targetVal = root.querySelector('#pre-target')?.value.trim() || '';
    try {
      await api('/api/presets', {
        method: 'POST',
        body: {
          name: root.querySelector('#pre-name')?.value.trim(),
          type,
          agent: type === 'orca-cli' ? targetVal || 'claude' : '',
          providerId: type === 'provider' ? targetVal || 'local-ollama' : '',
          model: root.querySelector('#pre-model')?.value.trim() || '',
          notes: root.querySelector('#pre-notes')?.value.trim() || '',
        },
      });
      state.presetDraft = { id: '', name: '', type: 'orca-cli', agent: 'claude', providerId: 'local-ollama', model: '', effort: '', surface: 'chat', notes: '' };
      showToast('Đã lưu Preset Model.', 'ok');
      await Promise.all([refreshModels(), refreshOverview({ silent: true })]);
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  for (const btn of root.querySelectorAll('[data-preset-del]')) {
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/presets/${encodeURIComponent(btn.dataset.presetDel)}`, { method: 'DELETE' });
        showToast('Đã xóa Preset.', 'ok');
        await Promise.all([refreshModels(), refreshOverview({ silent: true })]);
      } catch (err) {
        showToast(err.message, 'err');
      }
    });
  }
}
