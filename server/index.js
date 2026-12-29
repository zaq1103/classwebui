const express = require('express');
const multer = require('multer');
const AdmZip = require('adm-zip');
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const { StorageService, normalizeRelPath, encodePathSegments } = require('./storage');

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_FILE_SIZE = Number(process.env.MAX_UPLOAD_FILE_SIZE) || 500 * 1024 * 1024;
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || '').trim();
const TOKEN_TTL_MS = 5 * 60 * 1000; // 5 minutes
const TMP_UPLOAD_DIR = path.join(os.tmpdir(), 'classwebui-uploads');

fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true });

const storage = new StorageService();
const app = express();

app.use(express.json({ limit: '5mb' }));

// Configure multer to stream large uploads (e.g. courseware videos) directly to disk temp files
const diskStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, TMP_UPLOAD_DIR),
  filename: (req, file, cb) => {
    const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    cb(null, unique);
  },
});

const upload = multer({
  storage: diskStorage,
  limits: {
    fileSize: MAX_UPLOAD_FILE_SIZE,
    files: 500,
  },
});

const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogv', '.ogg']);
const HTML_EXTS = new Set(['.html', '.htm']);

function genId(prefix) {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

function safeEqualString(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function createAdminToken() {
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const payload = String(expiresAt);
  const sig = crypto.createHmac('sha256', ADMIN_PASSWORD).update(`classwebui:${payload}`).digest('hex');
  return `${payload}.${sig}`;
}

function verifyAdminToken(token) {
  if (!ADMIN_PASSWORD) return true;
  if (!token || typeof token !== 'string') return false;
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expiresAt = Number(payload);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  const expected = crypto.createHmac('sha256', ADMIN_PASSWORD).update(`classwebui:${payload}`).digest('hex');
  return safeEqualString(sig, expected);
}

function isRequestAdminAuthenticated(req) {
  if (!ADMIN_PASSWORD) return true;
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    if (verifyAdminToken(authHeader.slice(7).trim())) return true;
  }
  const tokenHeader = req.headers['x-admin-token'];
  if (typeof tokenHeader === 'string' && verifyAdminToken(tokenHeader.trim())) return true;
  const passHeader = req.headers['x-admin-password'];
  if (typeof passHeader === 'string' && safeEqualString(passHeader, ADMIN_PASSWORD)) return true;
  return false;
}

function requireAdmin(req, res, next) {
  if (isRequestAdminAuthenticated(req)) {
    next();
    return;
  }
  res.status(401).json({
    error: '请先输入管理密码再修改课件',
    code: 'ADMIN_AUTH_REQUIRED',
  });
}

// Fix multer latin1 filename encoding for Chinese/UTF-8 names when needed
function decodeFilename(raw) {
  if (!raw) return 'unnamed';
  try {
    const decoded = Buffer.from(raw, 'latin1').toString('utf8');
    // Heuristic: if decoded contains replacement char, keep original
    if (decoded.includes('\uFFFD')) return raw;
    return decoded;
  } catch {
    return raw;
  }
}

function detectEntryFile(filePaths, preferred) {
  if (preferred) {
    const normPref = normalizeRelPath(preferred);
    if (filePaths.includes(normPref)) return normPref;
  }
  const htmlFiles = filePaths.filter((p) => HTML_EXTS.has(path.extname(p).toLowerCase()));
  if (htmlFiles.length > 0) {
    // Prefer top-level index.html, then any index.html, then shortest path
    const exactRootIndex = htmlFiles.find((p) => /^index\.html?$/i.test(p));
    if (exactRootIndex) return exactRootIndex;
    const anyIndex = htmlFiles
      .filter((p) => /(?:^|\/)index\.html?$/i.test(p))
      .sort((a, b) => a.split('/').length - b.split('/').length);
    if (anyIndex.length > 0) return anyIndex[0];
    return [...htmlFiles].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0];
  }
  const videoFiles = filePaths.filter((p) => VIDEO_EXTS.has(path.extname(p).toLowerCase()));
  if (videoFiles.length > 0) {
    return [...videoFiles].sort((a, b) => a.localeCompare(b))[0];
  }
  return filePaths[0] || '';
}

function detectItemType(entryFile, filePaths) {
  const entryExt = path.extname(entryFile || '').toLowerCase();
  if (HTML_EXTS.has(entryExt)) return 'html';
  if (VIDEO_EXTS.has(entryExt)) return 'video';
  if (filePaths.some((p) => HTML_EXTS.has(path.extname(p).toLowerCase()))) return 'html';
  if (filePaths.some((p) => VIDEO_EXTS.has(path.extname(p).toLowerCase()))) return 'video';
  return 'file';
}

function stripCommonRootPrefix(entries) {
  if (entries.length === 0) return entries;
  const splitPaths = entries.map((e) => e.relPath.split('/'));
  if (splitPaths.some((parts) => parts.length < 2)) return entries;
  const first = splitPaths[0][0];
  if (splitPaths.every((parts) => parts[0] === first)) {
    return entries.map((e) => ({
      ...e,
      relPath: e.relPath.split('/').slice(1).join('/'),
    }));
  }
  return entries;
}

function buildBreadcrumbs(store, folderId) {
  const crumbs = [];
  let currentId = folderId || null;
  const seen = new Set();
  while (currentId) {
    if (seen.has(currentId)) break;
    seen.add(currentId);
    const folder = store.folders.find((f) => f.id === currentId);
    if (!folder) break;
    crumbs.unshift({ id: folder.id, name: folder.name, parentId: folder.parentId || null });
    currentId = folder.parentId || null;
  }
  return crumbs;
}

function collectDescendantFolderIds(store, rootId) {
  const ids = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of store.folders) {
      if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) {
        ids.add(f.id);
        changed = true;
      }
    }
  }
  return ids;
}

function enrichItem(item) {
  const entryEncoded = item.entryFile ? encodePathSegments(item.entryFile) : '';
  return {
    ...item,
    contentUrl: item.entryFile ? `/content/${encodeURIComponent(item.id)}/${entryEncoded}` : null,
  };
}

function buildVideoPlayerHtml(title, videoRelPath) {
  const safeTitle = String(title || '课堂视频').replace(/[&<>"]/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
  }[ch]));
  const src = `./${encodePathSegments(videoRelPath)}`;
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%; height: 100%;
      background: #0f172a;
      color: #f8fafc;
      font-family: "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    video {
      width: 100%;
      height: 100%;
      max-height: 100vh;
      object-fit: contain;
      background: #000;
    }
  </style>
</head>
<body>
  <video src="${src}" controls playsinline preload="metadata"></video>
</body>
</html>`;
}

async function cleanupTempFiles(files) {
  if (!Array.isArray(files)) return;
  for (const f of files) {
    if (f && f.path) {
      await fsp.rm(f.path, { force: true }).catch(() => {});
    }
  }
}

// ---------- API Routes ----------

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    storageMode: storage.mode,
    passwordRequired: Boolean(ADMIN_PASSWORD),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/auth/status', (req, res) => {
  res.json({
    passwordRequired: Boolean(ADMIN_PASSWORD),
    authenticated: isRequestAdminAuthenticated(req),
  });
});

app.post('/api/auth/verify', (req, res) => {
  if (!ADMIN_PASSWORD) {
    res.json({ ok: true, passwordRequired: false, authenticated: true, token: '' });
    return;
  }
  const password = String((req.body && req.body.password) || '');
  if (!safeEqualString(password, ADMIN_PASSWORD)) {
    res.status(401).json({ error: '管理密码不正确，请重试' });
    return;
  }
  res.json({
    ok: true,
    passwordRequired: true,
    authenticated: true,
    token: createAdminToken(),
  });
});

app.get('/api/items', (req, res) => {
  const store = storage.getStore();
  const rawFolderId = req.query.folderId;
  const folderId = rawFolderId && rawFolderId !== 'root' ? String(rawFolderId) : null;
  const folder = folderId ? store.folders.find((f) => f.id === folderId) || null : null;

  if (folderId && !folder) {
    res.status(404).json({ error: '文件夹不存在' });
    return;
  }

  const childFolders = store.folders
    .filter((f) => (f.parentId || null) === folderId)
    .map((f) => {
      const subFoldersCount = store.folders.filter((sf) => sf.parentId === f.id).length;
      const itemsCount = store.items.filter((it) => (it.folderId || null) === f.id).length;
      return {
        ...f,
        subFoldersCount,
        itemsCount,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

  const childItems = store.items
    .filter((it) => (it.folderId || null) === folderId)
    .map(enrichItem)
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));

  res.json({
    folder,
    breadcrumbs: buildBreadcrumbs(store, folderId),
    folders: childFolders,
    items: childItems,
    allFolders: [...store.folders].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
    storageMode: storage.mode,
    passwordRequired: Boolean(ADMIN_PASSWORD),
    authenticated: isRequestAdminAuthenticated(req),
  });
});

app.post('/api/folders', requireAdmin, async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const parentId = req.body.parentId ? String(req.body.parentId) : null;
    if (!name) {
      res.status(400).json({ error: '请输入文件夹名称' });
      return;
    }
    const store = storage.getStore();
    if (parentId && !store.folders.some((f) => f.id === parentId)) {
      res.status(400).json({ error: '上级文件夹不存在' });
      return;
    }
    const now = new Date().toISOString();
    const folder = {
      id: genId('fld'),
      name: name.slice(0, 80),
      parentId,
      createdAt: now,
      updatedAt: now,
    };
    store.folders.push(folder);
    await storage.saveStore(store);
    res.status(201).json(folder);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '创建文件夹失败' });
  }
});

app.patch('/api/folders/:id', requireAdmin, async (req, res) => {
  try {
    const store = storage.getStore();
    const folder = store.folders.find((f) => f.id === req.params.id);
    if (!folder) {
      res.status(404).json({ error: '文件夹不存在' });
      return;
    }

    if (typeof req.body.name === 'string') {
      const nextName = req.body.name.trim();
      if (!nextName) {
        res.status(400).json({ error: '文件夹名称不能为空' });
        return;
      }
      folder.name = nextName.slice(0, 80);
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'parentId')) {
      const nextParent = req.body.parentId ? String(req.body.parentId) : null;
      if (nextParent) {
        const descendants = collectDescendantFolderIds(store, folder.id);
        if (descendants.has(nextParent)) {
          res.status(400).json({ error: '不能把文件夹移动到它自己或子文件夹中' });
          return;
        }
        if (!store.folders.some((f) => f.id === nextParent)) {
          res.status(400).json({ error: '目标文件夹不存在' });
          return;
        }
      }
      folder.parentId = nextParent;
    }

    folder.updatedAt = new Date().toISOString();
    await storage.saveStore(store);
    res.json(folder);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '更新文件夹失败' });
  }
});

app.delete('/api/folders/:id', requireAdmin, async (req, res) => {
  try {
    const store = storage.getStore();
    const targetId = req.params.id;
    if (!store.folders.some((f) => f.id === targetId)) {
      res.status(404).json({ error: '文件夹不存在' });
      return;
    }

    const folderIdsToDelete = collectDescendantFolderIds(store, targetId);
    const itemsToDelete = store.items.filter((it) => it.folderId && folderIdsToDelete.has(it.folderId));

    for (const item of itemsToDelete) {
      await storage.deleteCourseFiles(item.id);
    }

    store.items = store.items.filter((it) => !it.folderId || !folderIdsToDelete.has(it.folderId));
    store.folders = store.folders.filter((f) => !folderIdsToDelete.has(f.id));
    await storage.saveStore(store);

    res.json({ ok: true, deletedFolders: folderIdsToDelete.size, deletedItems: itemsToDelete.length });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '删除文件夹失败' });
  }
});

app.post('/api/upload', requireAdmin, upload.array('files', 500), async (req, res) => {
  const uploadedFiles = req.files || [];
  try {
    if (uploadedFiles.length === 0) {
      res.status(400).json({ error: '请先选择要上传的课件文件' });
      return;
    }

    const store = storage.getStore();
    const folderId = req.body.folderId && req.body.folderId !== 'root' ? String(req.body.folderId) : null;
    if (folderId && !store.folders.some((f) => f.id === folderId)) {
      res.status(400).json({ error: '目标文件夹不存在' });
      return;
    }

    let customPaths = [];
    if (req.body.paths) {
      try {
        const parsed = JSON.parse(req.body.paths);
        if (Array.isArray(parsed)) customPaths = parsed;
      } catch {
        customPaths = [];
      }
    }

    const courseId = genId('cw');
    const savedPaths = [];
    let totalSize = 0;

    // Single ZIP file => auto-extract!
    if (uploadedFiles.length === 1 && path.extname(decodeFilename(uploadedFiles[0].originalname)).toLowerCase() === '.zip') {
      const zipFile = uploadedFiles[0];
      const zipOriginalName = decodeFilename(zipFile.originalname);
      const zip = new AdmZip(zipFile.path);
      const zipEntries = zip.getEntries().filter((e) => !e.isDirectory);
      const rawEntries = [];
      for (const entry of zipEntries) {
        const rel = normalizeRelPath(entry.entryName);
        if (!rel) continue;
        // Skip macOS junk files
        if (rel.startsWith('__MACOSX/') || path.basename(rel) === '.DS_Store') continue;
        rawEntries.push({ relPath: rel, entry });
      }
      const normalizedEntries = stripCommonRootPrefix(rawEntries);
      if (normalizedEntries.length === 0) {
        res.status(400).json({ error: 'ZIP 压缩包内没有可用文件' });
        return;
      }
      for (const item of normalizedEntries) {
        const buf = item.entry.getData();
        const saved = await storage.putBuffer(courseId, item.relPath, buf);
        savedPaths.push(saved.path);
        totalSize += saved.size;
      }

      const entryFile = detectEntryFile(savedPaths, req.body.entryFile);
      const type = detectItemType(entryFile, savedPaths);
      const defaultTitle = path.basename(zipOriginalName, path.extname(zipOriginalName));
      const title = String(req.body.title || '').trim() || defaultTitle || '未命名课件';
      const now = new Date().toISOString();

      const hasVideo = savedPaths.some((p) => VIDEO_EXTS.has(path.extname(p).toLowerCase()));
      let finalEntry = entryFile;
      if (type === 'video' && !savedPaths.some((p) => HTML_EXTS.has(path.extname(p).toLowerCase()))) {
        const playerBuf = Buffer.from(buildVideoPlayerHtml(title, entryFile), 'utf8');
        await storage.putBuffer(courseId, '__player__.html', playerBuf);
        finalEntry = '__player__.html';
      }

      const record = {
        id: courseId,
        title: title.slice(0, 120),
        folderId,
        type,
        entryFile: finalEntry,
        fileCount: savedPaths.length,
        hasVideo,
        totalSize,
        createdAt: now,
        updatedAt: now,
      };
      store.items.push(record);
      await storage.saveStore(store);
      res.status(201).json(enrichItem(record));
      return;
    }

    // Normal single file / multi-file / folder upload
    const prepared = uploadedFiles.map((f, idx) => {
      const originalName = decodeFilename(f.originalname);
      const suppliedPath = customPaths[idx] ? String(customPaths[idx]) : originalName;
      const relPath = normalizeRelPath(suppliedPath) || normalizeRelPath(originalName) || `file-${idx}`;
      return { file: f, relPath, originalName };
    });

    const normalized = stripCommonRootPrefix(prepared);
    const seenPaths = new Set();
    for (const item of normalized) {
      let targetRel = item.relPath;
      // Avoid accidental duplicate names
      if (seenPaths.has(targetRel)) {
        const ext = path.extname(targetRel);
        const base = targetRel.slice(0, targetRel.length - ext.length);
        targetRel = `${base}-${seenPaths.size}${ext}`;
      }
      seenPaths.add(targetRel);

      const saved = await storage.putFile(courseId, targetRel, item.file.path);
      savedPaths.push(saved.path);
      totalSize += saved.size;
    }

    const entryFile = detectEntryFile(savedPaths, req.body.entryFile);
    const type = detectItemType(entryFile, savedPaths);
    const hasVideo = savedPaths.some((p) => VIDEO_EXTS.has(path.extname(p).toLowerCase()));

    let inferredTitle = '未命名课件';
    if (customPaths.length > 0 && customPaths[0].includes('/')) {
      inferredTitle = customPaths[0].split('/')[0] || inferredTitle;
    } else if (entryFile) {
      inferredTitle = path.basename(entryFile, path.extname(entryFile));
    }
    const title = String(req.body.title || '').trim() || inferredTitle;

    let finalEntry = entryFile;
    if (type === 'video' && !savedPaths.some((p) => HTML_EXTS.has(path.extname(p).toLowerCase()))) {
      const playerBuf = Buffer.from(buildVideoPlayerHtml(title, entryFile), 'utf8');
      await storage.putBuffer(courseId, '__player__.html', playerBuf);
      finalEntry = '__player__.html';
    }

    const now = new Date().toISOString();
    const record = {
      id: courseId,
      title: title.slice(0, 120),
      folderId,
      type,
      entryFile: finalEntry,
      fileCount: savedPaths.length,
      hasVideo,
      totalSize,
      createdAt: now,
      updatedAt: now,
    };
    store.items.push(record);
    await storage.saveStore(store);

    res.status(201).json(enrichItem(record));
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ error: err.message || '上传失败' });
  } finally {
    await cleanupTempFiles(uploadedFiles);
  }
});

// Append extra files (e.g., video/assets) to an existing courseware bundle
app.post('/api/items/:id/files', requireAdmin, upload.array('files', 200), async (req, res) => {
  const uploadedFiles = req.files || [];
  try {
    const store = storage.getStore();
    const item = store.items.find((it) => it.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: '课件不存在' });
      return;
    }
    if (uploadedFiles.length === 0) {
      res.status(400).json({ error: '请选择要追加的文件' });
      return;
    }

    const subDir = normalizeRelPath(req.body.subDir || '');
    for (const f of uploadedFiles) {
      const originalName = decodeFilename(f.originalname);
      const rel = normalizeRelPath(subDir ? `${subDir}/${originalName}` : originalName);
      if (!rel) continue;
      await storage.putFile(item.id, rel, f.path);
    }

    const allFiles = (await storage.listCourseFiles(item.id)).filter((f) => f.path !== '__player__.html');
    item.fileCount = allFiles.length;
    item.totalSize = allFiles.reduce((sum, f) => sum + (f.size || 0), 0);
    item.hasVideo = allFiles.some((f) => VIDEO_EXTS.has(path.extname(f.path).toLowerCase()));
    if (item.type === 'file' || !item.entryFile) {
      const paths = allFiles.map((f) => f.path);
      const nextEntry = detectEntryFile(paths);
      if (nextEntry) {
        item.entryFile = nextEntry;
        item.type = detectItemType(nextEntry, paths);
      }
    }
    item.updatedAt = new Date().toISOString();
    await storage.saveStore(store);

    res.json({ item: enrichItem(item), files: allFiles });
  } catch (err) {
    console.error('Append files error:', err);
    res.status(500).json({ error: '追加文件失败' });
  } finally {
    await cleanupTempFiles(uploadedFiles);
  }
});

app.get('/api/items/:id/files', async (req, res) => {
  try {
    const store = storage.getStore();
    const item = store.items.find((it) => it.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: '课件不存在' });
      return;
    }
    const files = (await storage.listCourseFiles(item.id)).filter((f) => f.path !== '__player__.html');
    res.json({ item: enrichItem(item), files });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '获取文件列表失败' });
  }
});

app.patch('/api/items/:id', requireAdmin, async (req, res) => {
  try {
    const store = storage.getStore();
    const item = store.items.find((it) => it.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: '课件不存在' });
      return;
    }

    if (typeof req.body.title === 'string') {
      const nextTitle = req.body.title.trim();
      if (!nextTitle) {
        res.status(400).json({ error: '课件名称不能为空' });
        return;
      }
      item.title = nextTitle.slice(0, 120);
    }

    if (Object.prototype.hasOwnProperty.call(req.body, 'folderId')) {
      const nextFolder = req.body.folderId && req.body.folderId !== 'root' ? String(req.body.folderId) : null;
      if (nextFolder && !store.folders.some((f) => f.id === nextFolder)) {
        res.status(400).json({ error: '目标文件夹不存在' });
        return;
      }
      item.folderId = nextFolder;
    }

    if (typeof req.body.entryFile === 'string') {
      const nextEntry = normalizeRelPath(req.body.entryFile);
      if (nextEntry) {
        item.entryFile = nextEntry;
        item.type = detectItemType(nextEntry, [nextEntry]);
      }
    }

    item.updatedAt = new Date().toISOString();
    await storage.saveStore(store);
    res.json(enrichItem(item));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '更新课件失败' });
  }
});

app.delete('/api/items/:id', requireAdmin, async (req, res) => {
  try {
    const store = storage.getStore();
    const idx = store.items.findIndex((it) => it.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: '课件不存在' });
      return;
    }
    const [removed] = store.items.splice(idx, 1);
    await storage.deleteCourseFiles(removed.id);
    await storage.saveStore(store);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '删除课件失败' });
  }
});

// Serve courseware HTML, videos, images, JS, CSS with full relative path & HTTP Range support
app.get('/content/:courseId/*', async (req, res) => {
  try {
    const courseId = req.params.courseId;
    const rawPath = req.params[0] || '';
    await storage.serveContent(courseId, rawPath, req, res);
  } catch (err) {
    console.error('Content serve error:', err);
    if (!res.headersSent) res.status(500).send('Failed to serve courseware file');
  }
});

// Redirect bare /content/:courseId to its entry file
app.get('/content/:courseId', (req, res) => {
  const store = storage.getStore();
  const item = store.items.find((it) => it.id === req.params.courseId);
  if (!item || !item.entryFile) {
    res.status(404).send('Courseware not found');
    return;
  }
  res.redirect(302, `/content/${encodeURIComponent(item.id)}/${encodePathSegments(item.entryFile)}`);
});

// Multer error handler
app.use((err, req, res, next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: `文件超过限制（最大 ${Math.round(MAX_UPLOAD_FILE_SIZE / 1024 / 1024)} MB）` });
    return;
  }
  next(err);
});

// Static frontend
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

async function start() {
  await storage.init();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ClassWebUI listening on http://localhost:${PORT} (storage: ${storage.mode})`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
