export function renderResourcesView(root, ctx) {
  const { state, api, escapeHtml, formatBytes, showToast, openConfirm, refreshResources, refreshOverview } = ctx;
  const resData = state.resourcesData || state.overview || {};
  const mem = resData.memory || state.overview?.memory || {};
  const worktrees = Array.isArray(resData.worktrees) ? resData.worktrees : [];
  const terminals = Array.isArray(resData.terminals) ? resData.terminals : [];
  const refreshMode = state.overview?.config?.refreshMode || resData.refreshMode || 'smart';
  const orcaConnected = (resData.orcaStatus || state.overview?.orcaStatus)?.state === 'connected';

  const scanMap = new Map();
  for (const item of state.diskScan?.scans || []) {
    scanMap.set(item.path, item);
  }

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Tối ưu RAM & Ổ đĩa</h1>
        <p class="page-desc">Giải phóng RAM bằng cách đóng terminal không còn dùng, và kiểm tra dung lượng thật từng worktree (không đếm trùng thư viện Junction).</p>
      </div>
      <div class="row-wrap">
        <button id="btn-scan-disk" class="btn btn-primary btn-sm" type="button" ${worktrees.length === 0 ? 'disabled' : ''}>
          Quét dung lượng worktree
        </button>
      </div>
    </div>

    <div class="grid-4" style="margin-bottom: 16px;">
      <div class="stat-box">
        <div class="stat-label">RAM hệ thống còn trống</div>
        <div class="stat-value">${formatBytes(mem.freeBytes)}</div>
        <div class="muted">${Number(mem.freePercent || 0)}% trên tổng ${formatBytes(mem.totalBytes)}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">RAM của lớp OrcaVN</div>
        <div class="stat-value">${formatBytes(mem.appRssBytes)}</div>
        <div class="muted">0 node_modules • Node thuần</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">Worktree đang quản lý</div>
        <div class="stat-value">${worktrees.length}</div>
        <div class="muted">Mỗi worktree = 1 nhánh riêng</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">Terminal đang mở</div>
        <div class="stat-value">${terminals.length || worktrees.reduce((s, w) => s + Number(w.terminalCount || 0), 0)}</div>
        <div class="muted">Đóng bớt để giảm RAM</div>
      </div>
    </div>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Chế độ làm mới (giảm CPU/RAM chạy nền)</h2>
          <p class="panel-sub">Mặc định tự tạm dừng ngay khi bạn chuyển sang cửa sổ khác hoặc ẩn tab trình duyệt.</p>
        </div>
      </div>
      <div class="row-wrap">
        <button id="btn-refresh-smart" class="preset-chip ${refreshMode === 'smart' ? 'active' : ''}" type="button">
          Thông minh (8s chỉ khi đang mở tab)
        </button>
        <button id="btn-refresh-manual" class="preset-chip ${refreshMode === 'manual' ? 'active' : ''}" type="button">
          Thủ công (siêu nhẹ, 0 timer nền)
        </button>
      </div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Worktree & Terminal đang chiếm tài nguyên</h2>
          <p class="panel-sub">Đóng toàn bộ terminal của một worktree sẽ giải phóng RAM ngay lập tức nhưng vẫn giữ nguyên code và nhánh Git.</p>
        </div>
        ${
          state.diskScan
            ? `<div class="row-wrap">
                <span class="badge">Dung lượng riêng: ${formatBytes(state.diskScan.totalOwnBytes)}</span>
                <span class="badge badge-ok">Đã tiết kiệm nhờ liên kết: ${formatBytes(state.diskScan.totalSavedBytes)}</span>
              </div>`
            : ''
        }
      </div>

      ${
        worktrees.length === 0
          ? '<div class="empty-state">Không có worktree nào đang mở để tối ưu.</div>'
          : `<div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Worktree</th>
                    <th>Terminal</th>
                    <th>Dung lượng thật</th>
                    <th>Thao tác tối ưu</th>
                  </tr>
                </thead>
                <tbody>
                  ${worktrees
                    .map((w) => {
                      const scan = scanMap.get(w.path);
                      return `
                        <tr>
                          <td>
                            <strong>${escapeHtml(w.name || w.id)}</strong>
                            <div class="muted mono">${escapeHtml(w.path || '')}</div>
                          </td>
                          <td>${Number(w.terminalCount ?? 0)}</td>
                          <td>
                            ${
                              scan
                                ? scan.exists
                                  ? `<div><strong>${formatBytes(scan.ownBytes)}</strong>${scan.truncated ? ' (ước lượng nhanh)' : ''}</div>
                                     ${
                                       scan.totalSavedBytes > 0
                                         ? `<div class="text-ok">Tiết kiệm ${formatBytes(scan.totalSavedBytes)} qua ${scan.sharedLinks.length} liên kết</div>`
                                         : ''
                                     }`
                                  : '<span class="muted">Thư mục chưa có trên ổ đĩa</span>'
                                : '<span class="muted">Chưa quét (bấm Quét dung lượng)</span>'
                            }
                          </td>
                          <td>
                            <div class="row-wrap">
                              <button class="btn btn-secondary btn-sm" data-res-close="${escapeHtml(`id:${w.id}`)}" type="button">Đóng hết terminal</button>
                              <button class="btn btn-danger btn-sm" data-res-rm="${escapeHtml(`id:${w.id}`)}" data-res-name="${escapeHtml(w.name || w.id)}" type="button">Xóa worktree</button>
                            </div>
                          </td>
                        </tr>
                      `;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </section>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Dọn dẹp Worktree tự động qua Orca</h2>
          <p class="panel-sub">Xem trước danh sách worktree cũ đủ điều kiện dọn dẹp theo quy tắc bạn đặt trong Orca.</p>
        </div>
        <div class="row-wrap">
          <button id="btn-cleanup-preview" class="btn btn-secondary btn-sm" type="button" ${!orcaConnected ? 'disabled' : ''}>
            Xem trước danh sách dọn
          </button>
          <button id="btn-cleanup-run" class="btn btn-danger btn-sm" type="button" ${!orcaConnected ? 'disabled' : ''}>
            Chạy dọn dẹp ngay
          </button>
        </div>
      </div>

      ${
        state.cleanupPreview
          ? (() => {
              const candidates = Array.isArray(state.cleanupPreview?.candidates)
                ? state.cleanupPreview.candidates
                : Array.isArray(state.cleanupPreview)
                  ? state.cleanupPreview
                  : [];
              if (candidates.length === 0) {
                return '<div class="alert-item ok">Hiện không có worktree nào thuộc diện dọn dẹp tự động.</div>';
              }
              return `
                <div class="stack-sm">
                  ${candidates
                    .map(
                      (c) => `
                    <div class="check-item">
                      <div>
                        <strong>${escapeHtml(c.name || c.worktreeId || 'worktree')}</strong>
                        <span class="badge mono">${escapeHtml(c.branch || '')}</span>
                        <div class="muted">${escapeHtml(c.reason || c.action || '')}</div>
                      </div>
                      <span class="badge badge-warn">${escapeHtml(c.action || 'remove')}</span>
                    </div>`
                    )
                    .join('')}
                </div>`;
            })()
          : '<div class="muted">Bấm "Xem trước danh sách dọn" để kiểm tra trước khi xóa bất kỳ worktree nào.</div>'
      }
    </section>
  `;

  const setRefresh = async (mode) => {
    try {
      await api('/api/settings', { method: 'POST', body: { refreshMode: mode } });
      showToast(
        mode === 'smart'
          ? 'Đã bật chế độ làm mới thông minh (8s khi mở tab).'
          : 'Đã chuyển sang chế độ thủ công siêu nhẹ.',
        'ok'
      );
      await refreshOverview();
      await refreshResources();
    } catch (err) {
      showToast(err.message, 'err');
    }
  };

  root.querySelector('#btn-refresh-smart')?.addEventListener('click', () => setRefresh('smart'));
  root.querySelector('#btn-refresh-manual')?.addEventListener('click', () => setRefresh('manual'));

  root.querySelector('#btn-scan-disk')?.addEventListener('click', async () => {
    const btn = root.querySelector('#btn-scan-disk');
    if (btn) btn.disabled = true;
    try {
      const paths = worktrees.map((w) => w.path).filter(Boolean);
      const res = await api('/api/resources/scan-disk', {
        method: 'POST',
        body: { paths },
      });
      state.diskScan = res;
      showToast('Đã quét xong dung lượng thật của các worktree.', 'ok');
      renderResourcesView(root, ctx);
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  for (const btn of root.querySelectorAll('[data-res-close]')) {
    btn.addEventListener('click', async () => {
      try {
        await api('/api/resources/close-terminals', {
          method: 'POST',
          body: { selector: btn.dataset.resClose },
        });
        showToast('Đã đóng toàn bộ terminal để tiết kiệm RAM.', 'ok');
        await Promise.all([refreshOverview({ silent: true }), refreshResources()]);
      } catch (err) {
        showToast(err.message, 'err');
      }
    });
  }

  for (const btn of root.querySelectorAll('[data-res-rm]')) {
    btn.addEventListener('click', async () => {
      const ok = await openConfirm(
        'Xóa worktree',
        `Bạn có chắc muốn xóa worktree "${btn.dataset.resName}" để giải phóng dung lượng đĩa?`,
        'Xóa worktree'
      );
      if (!ok) return;
      try {
        await api('/api/worktrees/remove', {
          method: 'POST',
          body: { selector: btn.dataset.resRm, confirm: true },
        });
        showToast(`Đã xóa worktree "${btn.dataset.resName}".`, 'ok');
        state.diskScan = null;
        await Promise.all([refreshOverview({ silent: true }), refreshResources()]);
      } catch (err) {
        showToast(err.message, 'err');
      }
    });
  }

  root.querySelector('#btn-cleanup-preview')?.addEventListener('click', async () => {
    try {
      const res = await api('/api/resources/cleanup-preview');
      state.cleanupPreview = res.preview;
      renderResourcesView(root, ctx);
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  root.querySelector('#btn-cleanup-run')?.addEventListener('click', async () => {
    const ok = await openConfirm(
      'Chạy dọn dẹp worktree tự động',
      'Thao tác này sẽ xóa các worktree đạt điều kiện dọn dẹp trong quy tắc của Orca. Bạn muốn tiếp tục?',
      'Chạy dọn dẹp'
    );
    if (!ok) return;
    try {
      await api('/api/resources/cleanup-run', {
        method: 'POST',
        body: { confirm: true },
      });
      state.cleanupPreview = null;
      state.diskScan = null;
      showToast('Đã chạy dọn dẹp worktree trong Orca.', 'ok');
      await Promise.all([refreshOverview({ silent: true }), refreshResources()]);
    } catch (err) {
      showToast(err.message, 'err');
    }
  });
}
