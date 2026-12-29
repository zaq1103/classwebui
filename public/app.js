(() => {
  const ADMIN_TOKEN_KEY = 'classwebui_admin_token';

  const state = {
    currentFolderId: null,
    currentFolder: null,
    breadcrumbs: [],
    folders: [],
    items: [],
    allFolders: [],
    storageMode: 'local',
    passwordRequired: false,
    authenticated: true,
    adminToken: sessionStorage.getItem(ADMIN_TOKEN_KEY) || '',
    pendingAdminAction: null,
    selectedFiles: [], // Array<{ file: File, relPath: string }>
    inputMode: null, // 'new-folder' | 'rename-folder' | 'rename-item'
    inputTargetId: null,
    activeManageTarget: null, // { kind: 'folder'|'item', data }
    activeFilesItem: null,
    confirmDeleteArmed: false,
    toastTimer: null,
  };

  const els = {
    libraryView: document.getElementById('libraryView'),
    viewerView: document.getElementById('viewerView'),
    currentFolderTitle: document.getElementById('currentFolderTitle'),
    currentFolderMeta: document.getElementById('currentFolderMeta'),
    storageBadge: document.getElementById('storageBadge'),
    foldersSection: document.getElementById('foldersSection'),
    foldersGrid: document.getElementById('foldersGrid'),
    itemsSection: document.getElementById('itemsSection'),
    itemsGrid: document.getElementById('itemsGrid'),
    emptyState: document.getElementById('emptyState'),
    btnHome: document.getElementById('btnHome'),
    btnBackUp: document.getElementById('btnBackUp'),
    dockBreadcrumbs: document.getElementById('dockBreadcrumbs'),
    btnLockAdmin: document.getElementById('btnLockAdmin'),
    btnNewFolder: document.getElementById('btnNewFolder'),
    btnOpenUpload: document.getElementById('btnOpenUpload'),

    coursewareFrame: document.getElementById('coursewareFrame'),
    viewerDock: document.getElementById('viewerDock'),
    btnViewerToggle: document.getElementById('btnViewerToggle'),
    btnViewerBack: document.getElementById('btnViewerBack'),
    viewerTitle: document.getElementById('viewerTitle'),
    btnViewerReload: document.getElementById('btnViewerReload'),
    btnViewerFullscreen: document.getElementById('btnViewerFullscreen'),
    viewerFullscreenText: document.getElementById('viewerFullscreenText'),
    btnViewerNewTab: document.getElementById('btnViewerNewTab'),
    btnViewerCollapse: document.getElementById('btnViewerCollapse'),

    sheetBackdrop: document.getElementById('sheetBackdrop'),
    uploadSheet: document.getElementById('uploadSheet'),
    uploadTargetFolder: document.getElementById('uploadTargetFolder'),
    dropZone: document.getElementById('dropZone'),
    btnPickFiles: document.getElementById('btnPickFiles'),
    btnPickFolder: document.getElementById('btnPickFolder'),
    btnPickZip: document.getElementById('btnPickZip'),
    inputFiles: document.getElementById('inputFiles'),
    inputFolder: document.getElementById('inputFolder'),
    inputZip: document.getElementById('inputZip'),
    selectedFilesBox: document.getElementById('selectedFilesBox'),
    selectedSummaryText: document.getElementById('selectedSummaryText'),
    selectedFilesList: document.getElementById('selectedFilesList'),
    btnClearSelection: document.getElementById('btnClearSelection'),
    uploadTitleInput: document.getElementById('uploadTitleInput'),
    entrySelectField: document.getElementById('entrySelectField'),
    uploadEntrySelect: document.getElementById('uploadEntrySelect'),
    uploadProgressWrap: document.getElementById('uploadProgressWrap'),
    uploadProgressBar: document.getElementById('uploadProgressBar'),
    uploadProgressText: document.getElementById('uploadProgressText'),
    btnStartUpload: document.getElementById('btnStartUpload'),

    inputSheet: document.getElementById('inputSheet'),
    inputSheetTitle: document.getElementById('inputSheetTitle'),
    inputSheetLabel: document.getElementById('inputSheetLabel'),
    inputSheetField: document.getElementById('inputSheetField'),
    btnConfirmInput: document.getElementById('btnConfirmInput'),

    manageSheet: document.getElementById('manageSheet'),
    manageSheetTitle: document.getElementById('manageSheetTitle'),
    manageSheetSubtitle: document.getElementById('manageSheetSubtitle'),
    manageActions: document.getElementById('manageActions'),

    moveSheet: document.getElementById('moveSheet'),
    moveSheetSubtitle: document.getElementById('moveSheetSubtitle'),
    moveFolderList: document.getElementById('moveFolderList'),

    filesSheet: document.getElementById('filesSheet'),
    filesSheetTitle: document.getElementById('filesSheetTitle'),
    courseFilesList: document.getElementById('courseFilesList'),
    inputAppendFiles: document.getElementById('inputAppendFiles'),
    btnAppendFiles: document.getElementById('btnAppendFiles'),

    authSheet: document.getElementById('authSheet'),
    authPasswordInput: document.getElementById('authPasswordInput'),
    authErrorText: document.getElementById('authErrorText'),
    btnConfirmAuth: document.getElementById('btnConfirmAuth'),

    toast: document.getElementById('toast'),
  };

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    let val = bytes;
    while (val >= 1024 && i < units.length - 1) {
      val /= 1024;
      i++;
    }
    return `${val < 10 && i > 0 ? val.toFixed(1) : Math.round(val)} ${units[i]}`;
  }

  function formatDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  function showToast(msg, isError = false) {
    els.toast.textContent = msg;
    els.toast.classList.toggle('error', isError);
    els.toast.classList.remove('hidden');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      els.toast.classList.add('hidden');
    }, isError ? 3600 : 2400);
  }

  function closeAllSheets() {
    els.sheetBackdrop.classList.add('hidden');
    [els.uploadSheet, els.inputSheet, els.manageSheet, els.moveSheet, els.filesSheet, els.authSheet].forEach((el) => {
      el.classList.add('hidden');
    });
    state.confirmDeleteArmed = false;
  }

  function getAuthHeaders(extra = {}) {
    const headers = { ...extra };
    if (state.adminToken) {
      headers.Authorization = `Bearer ${state.adminToken}`;
    }
    return headers;
  }

  function updateLockButton() {
    const showLock = state.passwordRequired && state.authenticated;
    els.btnLockAdmin.classList.toggle('hidden', !showLock);
  }

  function clearAdminAuth() {
    clearTimeout(state.authExpireTimer);
    state.adminToken = '';
    state.authenticated = !state.passwordRequired;
    sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    updateLockButton();
  }

  function openAuthSheet(onSuccess = null) {
    state.pendingAdminAction = onSuccess;
    els.authPasswordInput.value = '';
    els.authErrorText.classList.add('hidden');
    els.authErrorText.textContent = '';
    openSheet(els.authSheet);
    setTimeout(() => els.authPasswordInput.focus(), 120);
  }

  function ensureAdminAuth(actionFn) {
    if (!state.passwordRequired || state.authenticated) {
      actionFn();
      return;
    }
    openAuthSheet(actionFn);
  }

  async function submitAdminAuth() {
    const password = els.authPasswordInput.value;
    if (!password) {
      els.authErrorText.textContent = '请输入管理密码';
      els.authErrorText.classList.remove('hidden');
      return;
    }
    els.btnConfirmAuth.disabled = true;
    try {
      const res = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        els.authErrorText.textContent = data.error || '密码不正确';
        els.authErrorText.classList.remove('hidden');
        els.authPasswordInput.select();
        return;
      }
      state.adminToken = data.token || '';
      state.passwordRequired = Boolean(data.passwordRequired);
      state.authenticated = true;
      if (state.adminToken) {
        sessionStorage.setItem(ADMIN_TOKEN_KEY, state.adminToken);
        const expiresAt = Number(state.adminToken.split('.')[0]);
        const remain = expiresAt - Date.now();
        if (Number.isFinite(remain) && remain > 0) {
          clearTimeout(state.authExpireTimer);
          state.authExpireTimer = setTimeout(() => {
            clearAdminAuth();
            showToast('管理验证已满 5 分钟，已自动锁定');
          }, remain);
        }
      }
      updateLockButton();
      const next = state.pendingAdminAction;
      state.pendingAdminAction = null;
      closeAllSheets();
      showToast('已解锁管理权限');
      if (typeof next === 'function') next();
    } catch {
      els.authErrorText.textContent = '网络错误，请重试';
      els.authErrorText.classList.remove('hidden');
    } finally {
      els.btnConfirmAuth.disabled = false;
    }
  }

  async function adminFetch(url, options = {}) {
    const headers = getAuthHeaders(options.headers || {});
    const res = await fetch(url, { ...options, headers });
    if (res.status === 401) {
      state.passwordRequired = true;
      clearAdminAuth();
    }
    return res;
  }

  function openSheet(sheetEl) {
    closeAllSheets();
    els.sheetBackdrop.classList.remove('hidden');
    sheetEl.classList.remove('hidden');
  }

  async function fetchFolder(folderId = null, updateHash = true) {
    const query = folderId ? `?folderId=${encodeURIComponent(folderId)}` : '';
    const res = await fetch(`/api/items${query}`, { headers: getAuthHeaders() });
    if (res.status === 404 && folderId) {
      showToast('文件夹不存在，已返回根目录', true);
      return fetchFolder(null, true);
    }
    if (!res.ok) {
      throw new Error('加载课件列表失败');
    }
    const data = await res.json();
    state.currentFolderId = data.folder ? data.folder.id : null;
    state.currentFolder = data.folder;
    state.breadcrumbs = data.breadcrumbs || [];
    state.folders = data.folders || [];
    state.items = data.items || [];
    state.allFolders = data.allFolders || [];
    state.storageMode = data.storageMode || 'local';
    state.passwordRequired = Boolean(data.passwordRequired);
    state.authenticated = Boolean(data.authenticated);
    if (!state.authenticated && state.passwordRequired && state.adminToken) {
      clearAdminAuth();
    }
    updateLockButton();

    if (updateHash) {
      window.location.hash = state.currentFolderId ? `folder=${encodeURIComponent(state.currentFolderId)}` : '';
    }
    renderLibrary();
  }

  function renderLibrary() {
    const folderName = state.currentFolder ? state.currentFolder.name : '全部课件';
    els.currentFolderTitle.textContent = folderName;

    const totalFolders = state.folders.length;
    const totalItems = state.items.length;
    if (totalFolders === 0 && totalItems === 0) {
      els.currentFolderMeta.textContent = '暂无内容';
    } else {
      const parts = [];
      if (totalFolders > 0) parts.push(`${totalFolders} 个文件夹`);
      if (totalItems > 0) parts.push(`${totalItems} 份课件`);
      els.currentFolderMeta.textContent = parts.join(' · ');
    }

    if (state.storageMode === 'azure') {
      els.storageBadge.textContent = 'Azure 云端存储';
      els.storageBadge.classList.add('azure');
    } else {
      els.storageBadge.textContent = '本地存储';
      els.storageBadge.classList.remove('azure');
    }

    els.btnBackUp.disabled = !state.currentFolderId;

    // Render bottom breadcrumbs
    els.dockBreadcrumbs.innerHTML = '';
    const rootBtn = document.createElement('button');
    rootBtn.type = 'button';
    rootBtn.className = `crumb-btn${!state.currentFolderId ? ' active' : ''}`;
    rootBtn.textContent = '全部课件';
    rootBtn.addEventListener('click', () => fetchFolder(null));
    els.dockBreadcrumbs.appendChild(rootBtn);

    state.breadcrumbs.forEach((crumb, idx) => {
      const sep = document.createElement('span');
      sep.className = 'crumb-sep';
      sep.textContent = '›';
      els.dockBreadcrumbs.appendChild(sep);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `crumb-btn${idx === state.breadcrumbs.length - 1 ? ' active' : ''}`;
      btn.textContent = crumb.name;
      btn.addEventListener('click', () => fetchFolder(crumb.id));
      els.dockBreadcrumbs.appendChild(btn);
    });
    // Scroll breadcrumbs to end so current folder is always visible
    els.dockBreadcrumbs.scrollLeft = els.dockBreadcrumbs.scrollWidth;

    const isEmpty = totalFolders === 0 && totalItems === 0;
    els.emptyState.classList.toggle('hidden', !isEmpty);
    els.foldersSection.classList.toggle('hidden', totalFolders === 0);
    els.itemsSection.classList.toggle('hidden', totalItems === 0);

    // Folders grid
    els.foldersGrid.innerHTML = '';
    state.folders.forEach((folder) => {
      const card = document.createElement('div');
      card.className = 'folder-card';
      card.setAttribute('role', 'button');
      card.tabIndex = 0;

      const metaParts = [];
      if (folder.subFoldersCount > 0) metaParts.push(`${folder.subFoldersCount} 子文件夹`);
      if (folder.itemsCount > 0) metaParts.push(`${folder.itemsCount} 课件`);
      const metaText = metaParts.length > 0 ? metaParts.join(' · ') : '空文件夹';

      card.innerHTML = `
        <div class="folder-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
          </svg>
        </div>
        <div class="folder-info">
          <div class="folder-name">${escapeHtml(folder.name)}</div>
          <div class="folder-count">${escapeHtml(metaText)}</div>
        </div>
        <button type="button" class="card-manage-btn" aria-label="管理文件夹">管理</button>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('.card-manage-btn')) {
          e.stopPropagation();
          openFolderManage(folder);
          return;
        }
        fetchFolder(folder.id);
      });

      els.foldersGrid.appendChild(card);
    });

    // Items grid
    els.itemsGrid.innerHTML = '';
    state.items.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'course-card';
      card.setAttribute('role', 'button');
      card.tabIndex = 0;

      const isVideoOnly = item.type === 'video';
      const badges = [];
      if (isVideoOnly) {
        badges.push('<span class="badge badge-video">视频</span>');
      } else {
        badges.push('<span class="badge badge-html">HTML 课件</span>');
        if (item.hasVideo) {
          badges.push('<span class="badge badge-video">含视频</span>');
        }
      }
      if (item.fileCount > 1) {
        badges.push(`<span class="badge">${item.fileCount} 个文件</span>`);
      }

      const iconSvg = isVideoOnly
        ? '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>'
        : '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2.5"></rect><path d="M8 21h8M12 17v4"></path></svg>';

      card.innerHTML = `
        <div class="course-top">
          <div class="course-icon${isVideoOnly ? ' video' : ''}" aria-hidden="true">${iconSvg}</div>
          <div class="course-title-wrap">
            <h3 class="course-title">${escapeHtml(item.title)}</h3>
            <div class="course-badges">${badges.join('')}</div>
          </div>
        </div>
        <div class="course-footer">
          <span class="course-meta">${formatBytes(item.totalSize)} · ${formatDate(item.updatedAt || item.createdAt)}</span>
          <button type="button" class="card-manage-btn" aria-label="管理课件">管理</button>
        </div>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('.card-manage-btn')) {
          e.stopPropagation();
          openItemManage(item);
          return;
        }
        openCourseware(item);
      });

      els.itemsGrid.appendChild(card);
    });
  }

  // ===== 课件打开 / 全屏预览 =====
  function openCourseware(item) {
    if (!item || !item.contentUrl) {
      showToast('该课件没有可打开的入口文件', true);
      return;
    }
    els.viewerTitle.textContent = item.title;
    els.coursewareFrame.src = item.contentUrl;
    els.btnViewerNewTab.href = item.contentUrl;
    els.viewerDock.classList.remove('collapsed');
    els.viewerView.classList.remove('hidden');
    els.viewerView.setAttribute('aria-hidden', 'false');
    els.libraryView.classList.add('hidden');
  }

  function closeCourseware() {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    els.coursewareFrame.src = 'about:blank';
    els.viewerView.classList.add('hidden');
    els.viewerView.setAttribute('aria-hidden', 'true');
    els.libraryView.classList.remove('hidden');
  }

  // ===== 上传逻辑 =====
  function openUploadSheet() {
    ensureAdminAuth(() => {
      resetUploadSelection();
      const targetName = state.currentFolder ? state.currentFolder.name : '全部课件';
      els.uploadTargetFolder.textContent = `上传到：${targetName}`;
      els.uploadTitleInput.value = '';
      els.uploadProgressWrap.classList.add('hidden');
      els.uploadProgressBar.style.width = '0%';
      els.btnStartUpload.disabled = true;
      openSheet(els.uploadSheet);
    });
  }

  function resetUploadSelection() {
    state.selectedFiles = [];
    els.inputFiles.value = '';
    els.inputFolder.value = '';
    els.inputZip.value = '';
    els.selectedFilesBox.classList.add('hidden');
    els.entrySelectField.classList.add('hidden');
    els.btnStartUpload.disabled = true;
  }

  function setSelectedFiles(fileList) {
    const arr = Array.from(fileList || []).map((file) => ({
      file,
      relPath: file.webkitRelativePath || file.name,
    }));
    if (arr.length === 0) {
      resetUploadSelection();
      return;
    }
    state.selectedFiles = arr;
    const totalBytes = arr.reduce((sum, x) => sum + (x.file.size || 0), 0);
    els.selectedSummaryText.textContent = `已选择 ${arr.length} 个文件（共 ${formatBytes(totalBytes)}）`;

    els.selectedFilesList.innerHTML = '';
    arr.slice(0, 30).forEach((entry) => {
      const li = document.createElement('li');
      li.innerHTML = `<span>${escapeHtml(entry.relPath)}</span><span>${formatBytes(entry.file.size)}</span>`;
      els.selectedFilesList.appendChild(li);
    });
    if (arr.length > 30) {
      const li = document.createElement('li');
      li.innerHTML = `<span>… 还有 ${arr.length - 30} 个文件</span><span></span>`;
      els.selectedFilesList.appendChild(li);
    }
    els.selectedFilesBox.classList.remove('hidden');

    // Auto-fill title if empty
    if (!els.uploadTitleInput.value.trim()) {
      const firstPath = arr[0].relPath;
      if (firstPath.includes('/')) {
        els.uploadTitleInput.value = firstPath.split('/')[0];
      } else {
        const htmlItem = arr.find((x) => /\.html?$/i.test(x.relPath));
        const pick = htmlItem || arr[0];
        els.uploadTitleInput.value = pick.file.name.replace(/\.[^.]+$/, '');
      }
    }

    // Multiple HTML files? Offer entry selector
    const htmlFiles = arr.filter((x) => /\.html?$/i.test(x.relPath));
    if (htmlFiles.length > 1) {
      // Strip common root folder for matching backend
      const splitAll = arr.map((x) => x.relPath.split('/'));
      const canStrip = splitAll.every((p) => p.length >= 2 && p[0] === splitAll[0][0]);
      els.uploadEntrySelect.innerHTML = '';
      htmlFiles.forEach((h) => {
        const val = canStrip ? h.relPath.split('/').slice(1).join('/') : h.relPath;
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = val;
        if (/(?:^|\/)index\.html?$/i.test(val)) opt.selected = true;
        els.uploadEntrySelect.appendChild(opt);
      });
      els.entrySelectField.classList.remove('hidden');
    } else {
      els.entrySelectField.classList.add('hidden');
    }

    els.btnStartUpload.disabled = false;
  }

  function startUpload() {
    if (state.selectedFiles.length === 0) return;

    const formData = new FormData();
    if (state.currentFolderId) formData.append('folderId', state.currentFolderId);
    const title = els.uploadTitleInput.value.trim();
    if (title) formData.append('title', title);
    if (!els.entrySelectField.classList.contains('hidden') && els.uploadEntrySelect.value) {
      formData.append('entryFile', els.uploadEntrySelect.value);
    }

    const paths = state.selectedFiles.map((x) => x.relPath);
    formData.append('paths', JSON.stringify(paths));
    state.selectedFiles.forEach((x) => {
      formData.append('files', x.file, x.file.name);
    });

    els.btnStartUpload.disabled = true;
    els.uploadProgressWrap.classList.remove('hidden');
    els.uploadProgressBar.style.width = '0%';
    els.uploadProgressText.textContent = '正在上传… 0%';

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    if (state.adminToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${state.adminToken}`);
    }

    xhr.upload.addEventListener('progress', (e) => {
      if (!e.lengthComputable) return;
      const pct = Math.min(99, Math.round((e.loaded / e.total) * 100));
      els.uploadProgressBar.style.width = `${pct}%`;
      els.uploadProgressText.textContent = pct >= 99 ? '上传完成，正在整理课件…' : `正在上传… ${pct}%`;
    });

    xhr.addEventListener('load', async () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        els.uploadProgressBar.style.width = '100%';
        els.uploadProgressText.textContent = '上传成功！';
        closeAllSheets();
        showToast('课件已上传，点击即可打开');
        await fetchFolder(state.currentFolderId, false);
      } else if (xhr.status === 401) {
        state.passwordRequired = true;
        clearAdminAuth();
        els.btnStartUpload.disabled = false;
        els.uploadProgressText.textContent = '请先验证管理密码';
        showToast('请先输入管理密码', true);
        openAuthSheet(() => openUploadSheet());
      } else {
        let msg = '上传失败，请重试';
        try {
          const data = JSON.parse(xhr.responseText);
          if (data.error) msg = data.error;
        } catch {}
        els.uploadProgressText.textContent = msg;
        els.btnStartUpload.disabled = false;
        showToast(msg, true);
      }
    });

    xhr.addEventListener('error', () => {
      els.btnStartUpload.disabled = false;
      els.uploadProgressText.textContent = '网络错误，上传失败';
      showToast('网络错误，上传失败', true);
    });

    xhr.send(formData);
  }

  // ===== 新建文件夹 / 重命名 =====
  function openNewFolderSheet() {
    ensureAdminAuth(() => {
      state.inputMode = 'new-folder';
      state.inputTargetId = null;
      els.inputSheetTitle.textContent = '新建文件夹';
      els.inputSheetLabel.textContent = '文件夹名称';
      els.inputSheetField.value = '';
      els.inputSheetField.placeholder = '例如：五年级上册 / 公开课';
      openSheet(els.inputSheet);
      setTimeout(() => els.inputSheetField.focus(), 120);
    });
  }

  function openRenameFolderSheet(folder) {
    ensureAdminAuth(() => {
      state.inputMode = 'rename-folder';
      state.inputTargetId = folder.id;
      els.inputSheetTitle.textContent = '重命名文件夹';
      els.inputSheetLabel.textContent = '新名称';
      els.inputSheetField.value = folder.name;
      openSheet(els.inputSheet);
      setTimeout(() => els.inputSheetField.focus(), 120);
    });
  }

  function openRenameItemSheet(item) {
    ensureAdminAuth(() => {
      state.inputMode = 'rename-item';
      state.inputTargetId = item.id;
      els.inputSheetTitle.textContent = '重命名课件';
      els.inputSheetLabel.textContent = '新名称';
      els.inputSheetField.value = item.title;
      openSheet(els.inputSheet);
      setTimeout(() => els.inputSheetField.focus(), 120);
    });
  }

  async function submitInputSheet() {
    const val = els.inputSheetField.value.trim();
    if (!val) {
      showToast('请输入名称', true);
      return;
    }

    try {
      if (state.inputMode === 'new-folder') {
        const res = await adminFetch('/api/folders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: val, parentId: state.currentFolderId }),
        });
        if (!res.ok) throw new Error((await res.json()).error || '创建失败');
        showToast('文件夹已创建');
      } else if (state.inputMode === 'rename-folder') {
        const res = await adminFetch(`/api/folders/${encodeURIComponent(state.inputTargetId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: val }),
        });
        if (!res.ok) throw new Error((await res.json()).error || '重命名失败');
        showToast('已更新文件夹名称');
      } else if (state.inputMode === 'rename-item') {
        const res = await adminFetch(`/api/items/${encodeURIComponent(state.inputTargetId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: val }),
        });
        if (!res.ok) throw new Error((await res.json()).error || '重命名失败');
        showToast('已更新课件名称');
      }
      closeAllSheets();
      await fetchFolder(state.currentFolderId, false);
    } catch (err) {
      showToast(err.message || '操作失败', true);
    }
  }

  // ===== 管理抽屉 =====
  function openFolderManage(folder) {
    state.activeManageTarget = { kind: 'folder', data: folder };
    state.confirmDeleteArmed = false;
    els.manageSheetTitle.textContent = folder.name;
    els.manageSheetSubtitle.textContent = '文件夹管理';
    els.manageActions.innerHTML = '';

    addManageBtn('进入文件夹', 'primary', () => {
      closeAllSheets();
      fetchFolder(folder.id);
    });
    addManageBtn('重命名文件夹', '', () => openRenameFolderSheet(folder));
    addManageBtn('移动到其他文件夹', '', () => openMoveSheet('folder', folder));
    addManageBtn('删除文件夹（含内部课件）', 'danger', async (btn) => {
      if (state.passwordRequired && !state.authenticated) {
        openAuthSheet(() => openFolderManage(folder));
        return;
      }
      if (!state.confirmDeleteArmed) {
        state.confirmDeleteArmed = true;
        btn.classList.remove('danger');
        btn.classList.add('danger-confirm');
        btn.textContent = '再次点击确认删除';
        return;
      }
      try {
        const res = await adminFetch(`/api/folders/${encodeURIComponent(folder.id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '删除失败');
        closeAllSheets();
        showToast('文件夹已删除');
        await fetchFolder(state.currentFolderId, false);
      } catch (err) {
        showToast(err.message || '删除失败', true);
      }
    });

    openSheet(els.manageSheet);
  }

  function openItemManage(item) {
    state.activeManageTarget = { kind: 'item', data: item };
    state.confirmDeleteArmed = false;
    els.manageSheetTitle.textContent = item.title;
    els.manageSheetSubtitle.textContent = `${formatBytes(item.totalSize)} · ${item.fileCount} 个文件`;
    els.manageActions.innerHTML = '';

    addManageBtn('打开使用', 'primary', () => {
      closeAllSheets();
      openCourseware(item);
    });
    addManageBtn('查看 / 追加视频与文件', '', () => openFilesSheet(item));
    addManageBtn('重命名课件', '', () => openRenameItemSheet(item));
    addManageBtn('移动到其他文件夹', '', () => openMoveSheet('item', item));

    if (item.contentUrl) {
      const link = document.createElement('a');
      link.href = item.contentUrl;
      link.target = '_blank';
      link.rel = 'noopener';
      link.className = 'action-item';
      link.textContent = '在新标签页打开';
      link.addEventListener('click', () => closeAllSheets());
      els.manageActions.appendChild(link);
    }

    addManageBtn('删除课件', 'danger', async (btn) => {
      if (state.passwordRequired && !state.authenticated) {
        openAuthSheet(() => openItemManage(item));
        return;
      }
      if (!state.confirmDeleteArmed) {
        state.confirmDeleteArmed = true;
        btn.classList.remove('danger');
        btn.classList.add('danger-confirm');
        btn.textContent = '再次点击确认删除';
        return;
      }
      try {
        const res = await adminFetch(`/api/items/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '删除失败');
        closeAllSheets();
        showToast('课件已删除');
        await fetchFolder(state.currentFolderId, false);
      } catch (err) {
        showToast(err.message || '删除失败', true);
      }
    });

    openSheet(els.manageSheet);
  }

  function addManageBtn(label, variant, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `action-item${variant ? ` ${variant}` : ''}`;
    btn.textContent = label;
    btn.addEventListener('click', () => onClick(btn));
    els.manageActions.appendChild(btn);
  }

  // ===== 移动到文件夹 =====
  function getFolderPathLabel(folder) {
    const names = [folder.name];
    let p = folder.parentId;
    const seen = new Set([folder.id]);
    while (p && !seen.has(p)) {
      seen.add(p);
      const found = state.allFolders.find((f) => f.id === p);
      if (!found) break;
      names.unshift(found.name);
      p = found.parentId;
    }
    return names.join(' / ');
  }

  function getDescendantIds(rootId) {
    const set = new Set([rootId]);
    let changed = true;
    while (changed) {
      changed = false;
      state.allFolders.forEach((f) => {
        if (f.parentId && set.has(f.parentId) && !set.has(f.id)) {
          set.add(f.id);
          changed = true;
        }
      });
    }
    return set;
  }

  function openMoveSheet(kind, target) {
    ensureAdminAuth(() => {
      els.moveSheetSubtitle.textContent = `选择「${kind === 'folder' ? target.name : target.title}」的目标位置`;
      els.moveFolderList.innerHTML = '';

      const blocked = kind === 'folder' ? getDescendantIds(target.id) : new Set();
      const currentParent = kind === 'folder' ? (target.parentId || null) : (target.folderId || null);

      const options = [{ id: null, label: '全部课件（根目录）' }];
      state.allFolders
        .filter((f) => !blocked.has(f.id))
        .forEach((f) => {
          options.push({ id: f.id, label: getFolderPathLabel(f) });
        });

      options.forEach((opt) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `picker-row${opt.id === currentParent ? ' current' : ''}`;
        btn.textContent = opt.id === currentParent ? `${opt.label}（当前位置）` : opt.label;
        btn.addEventListener('click', async () => {
          try {
            const url = kind === 'folder'
              ? `/api/folders/${encodeURIComponent(target.id)}`
              : `/api/items/${encodeURIComponent(target.id)}`;
            const body = kind === 'folder' ? { parentId: opt.id } : { folderId: opt.id };
            const res = await adminFetch(url, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            });
            if (!res.ok) throw new Error((await res.json()).error || '移动失败');
            closeAllSheets();
            showToast('已移动到目标文件夹');
            await fetchFolder(state.currentFolderId, false);
          } catch (err) {
            showToast(err.message || '移动失败', true);
          }
        });
        els.moveFolderList.appendChild(btn);
      });

      openSheet(els.moveSheet);
    });
  }

  // ===== 查看 / 追加课件文件 =====
  async function openFilesSheet(item) {
    state.activeFilesItem = item;
    els.filesSheetTitle.textContent = item.title;
    els.courseFilesList.innerHTML = '<li class="course-file-row"><span class="course-file-name">正在读取文件列表…</span></li>';
    openSheet(els.filesSheet);

    try {
      const res = await fetch(`/api/items/${encodeURIComponent(item.id)}/files`);
      if (!res.ok) throw new Error('读取失败');
      const data = await res.json();
      renderCourseFiles(data.item, data.files || []);
    } catch (err) {
      els.courseFilesList.innerHTML = `<li class="course-file-row"><span class="course-file-name">${escapeHtml(err.message)}</span></li>`;
    }
  }

  function renderCourseFiles(item, files) {
    els.courseFilesList.innerHTML = '';
    if (files.length === 0) {
      els.courseFilesList.innerHTML = '<li class="course-file-row"><span class="course-file-name">暂无文件</span></li>';
      return;
    }
    files.forEach((f) => {
      const li = document.createElement('li');
      li.className = 'course-file-row';
      const isHtml = /\.html?$/i.test(f.path);
      const isEntry = item.entryFile === f.path;
      li.innerHTML = `
        <span class="course-file-name">${escapeHtml(f.path)}</span>
        <span class="course-file-meta">${formatBytes(f.size)}</span>
      `;
      if (isHtml && !isEntry) {
        const setBtn = document.createElement('button');
        setBtn.type = 'button';
        setBtn.className = 'set-entry-btn';
        setBtn.textContent = '设为入口';
        setBtn.addEventListener('click', () => {
          ensureAdminAuth(async () => {
            const res = await adminFetch(`/api/items/${encodeURIComponent(item.id)}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ entryFile: f.path }),
            });
            if (res.ok) {
              showToast('已更换入口 HTML');
              const updated = await res.json();
              renderCourseFiles(updated, files);
              await fetchFolder(state.currentFolderId, false);
            } else {
              const errData = await res.json().catch(() => ({}));
              showToast(errData.error || '更换入口失败', true);
            }
          });
        });
        li.appendChild(setBtn);
      } else if (isEntry) {
        const tag = document.createElement('span');
        tag.className = 'badge badge-html';
        tag.textContent = '当前入口';
        li.appendChild(tag);
      }
      els.courseFilesList.appendChild(li);
    });
  }

  async function appendFilesToCourseware(fileList) {
    if (!state.activeFilesItem || !fileList || fileList.length === 0) return;
    const formData = new FormData();
    Array.from(fileList).forEach((f) => formData.append('files', f, f.name));
    showToast('正在追加文件…');
    try {
      const res = await adminFetch(`/api/items/${encodeURIComponent(state.activeFilesItem.id)}/files`, {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) throw new Error((await res.json()).error || '追加失败');
      const data = await res.json();
      renderCourseFiles(data.item, data.files || []);
      showToast('文件已追加到课件');
      await fetchFolder(state.currentFolderId, false);
    } catch (err) {
      showToast(err.message || '追加失败', true);
    } finally {
      els.inputAppendFiles.value = '';
    }
  }

  // ===== 事件绑定 =====
  function bindEvents() {
    els.btnHome.addEventListener('click', () => fetchFolder(null));
    els.btnBackUp.addEventListener('click', () => {
      const parentId = state.currentFolder ? state.currentFolder.parentId || null : null;
      fetchFolder(parentId);
    });
    els.btnLockAdmin.addEventListener('click', () => {
      clearAdminAuth();
      showToast('已锁定管理模式');
    });
    els.btnNewFolder.addEventListener('click', openNewFolderSheet);
    els.btnOpenUpload.addEventListener('click', openUploadSheet);

    document.querySelectorAll('[data-action="open-upload"]').forEach((el) => {
      el.addEventListener('click', openUploadSheet);
    });
    document.querySelectorAll('[data-action="open-new-folder"]').forEach((el) => {
      el.addEventListener('click', openNewFolderSheet);
    });
    document.querySelectorAll('[data-action="close-sheets"]').forEach((el) => {
      el.addEventListener('click', closeAllSheets);
    });
    els.sheetBackdrop.addEventListener('click', closeAllSheets);

    // Upload pickers
    els.btnPickFiles.addEventListener('click', () => els.inputFiles.click());
    els.btnPickFolder.addEventListener('click', () => els.inputFolder.click());
    els.btnPickZip.addEventListener('click', () => els.inputZip.click());

    els.inputFiles.addEventListener('change', (e) => setSelectedFiles(e.target.files));
    els.inputFolder.addEventListener('change', (e) => setSelectedFiles(e.target.files));
    els.inputZip.addEventListener('change', (e) => setSelectedFiles(e.target.files));
    els.btnClearSelection.addEventListener('click', resetUploadSelection);
    els.btnStartUpload.addEventListener('click', startUpload);

    // Drag & drop support for teacher laptop
    ['dragenter', 'dragover'].forEach((evt) => {
      els.dropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        els.dropZone.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      els.dropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        els.dropZone.classList.remove('dragover');
      });
    });
    els.dropZone.addEventListener('drop', (e) => {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        setSelectedFiles(e.dataTransfer.files);
      }
    });

    // Input modal
    els.btnConfirmInput.addEventListener('click', submitInputSheet);
    els.inputSheetField.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitInputSheet();
    });

    // Append files
    els.btnAppendFiles.addEventListener('click', () => {
      ensureAdminAuth(() => els.inputAppendFiles.click());
    });
    els.inputAppendFiles.addEventListener('change', (e) => appendFilesToCourseware(e.target.files));

    // Auth modal
    els.btnConfirmAuth.addEventListener('click', submitAdminAuth);
    els.authPasswordInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitAdminAuth();
    });

    // Viewer controls
    els.btnViewerBack.addEventListener('click', closeCourseware);
    els.btnViewerReload.addEventListener('click', () => {
      if (els.coursewareFrame.contentWindow) {
        els.coursewareFrame.contentWindow.location.reload();
      }
    });
    els.btnViewerCollapse.addEventListener('click', () => {
      els.viewerDock.classList.add('collapsed');
    });
    els.btnViewerToggle.addEventListener('click', () => {
      els.viewerDock.classList.remove('collapsed');
    });
    els.btnViewerFullscreen.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        els.viewerView.requestFullscreen?.().catch(() => {
          showToast('当前浏览器不支持全屏切换', true);
        });
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });
    document.addEventListener('fullscreenchange', () => {
      els.viewerFullscreenText.textContent = document.fullscreenElement ? '退出全屏' : '全屏';
    });

    // Keyboard escape closes sheet or viewer
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!els.sheetBackdrop.classList.contains('hidden')) {
          closeAllSheets();
        } else if (!els.viewerView.classList.contains('hidden')) {
          closeCourseware();
        }
      }
    });
  }

  function init() {
    bindEvents();
    const match = /folder=([^&]+)/.exec(window.location.hash || '');
    const initialFolder = match ? decodeURIComponent(match[1]) : null;
    fetchFolder(initialFolder, false).catch((err) => {
      els.currentFolderMeta.textContent = '加载失败，请刷新重试';
      showToast(err.message || '加载失败', true);
    });
  }

  init();
})();
