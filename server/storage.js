const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const mime = require('mime-types');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const FILES_DIR = path.join(DATA_DIR, 'files');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

const AZURE_CONN = (process.env.AZURE_STORAGE_CONNECTION_STRING || '').trim();
const AZURE_CONTAINER = (process.env.AZURE_STORAGE_CONTAINER || 'courseware').trim();
const AZURE_PUBLIC_BASE_URL = (process.env.AZURE_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
const META_BLOB_NAME = '__meta__/store.json';

function normalizeRelPath(relPath) {
  const cleaned = String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
  return cleaned;
}

function getContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.html' || ext === '.htm') return 'text/html; charset=utf-8';
  if (ext === '.js' || ext === '.mjs') return 'application/javascript; charset=utf-8';
  if (ext === '.css') return 'text/css; charset=utf-8';
  if (ext === '.json') return 'application/json; charset=utf-8';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.mp4' || ext === '.m4v') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.ogv' || ext === '.ogg') return 'video/ogg';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  const looked = mime.lookup(filePath);
  if (!looked) return 'application/octet-stream';
  if (looked.startsWith('text/') && !looked.includes('charset')) {
    return `${looked}; charset=utf-8`;
  }
  return looked;
}

function createEmptyStore() {
  return {
    version: 1,
    folders: [],
    items: [],
  };
}

function encodePathSegments(relPath) {
  return normalizeRelPath(relPath)
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
}

class StorageService {
  constructor() {
    this.mode = AZURE_CONN ? 'azure' : 'local';
    this.containerClient = null;
    this.storeCache = null;
    this.writeQueue = Promise.resolve();
  }

  async init() {
    if (this.mode === 'azure') {
      const { BlobServiceClient } = require('@azure/storage-blob');
      const blobServiceClient = BlobServiceClient.fromConnectionString(AZURE_CONN);
      this.containerClient = blobServiceClient.getContainerClient(AZURE_CONTAINER);
      await this.containerClient.createIfNotExists();
    } else {
      await fsp.mkdir(FILES_DIR, { recursive: true });
    }
    this.storeCache = await this._readStore();
  }

  async _readStore() {
    try {
      if (this.mode === 'azure') {
        const blob = this.containerClient.getBlockBlobClient(META_BLOB_NAME);
        if (!(await blob.exists())) return createEmptyStore();
        const dl = await blob.download(0);
        const raw = await streamToString(dl.readableStreamBody);
        const parsed = JSON.parse(raw);
        return {
          version: 1,
          folders: Array.isArray(parsed.folders) ? parsed.folders : [],
          items: Array.isArray(parsed.items) ? parsed.items : [],
        };
      }
      const raw = await fsp.readFile(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        version: 1,
        folders: Array.isArray(parsed.folders) ? parsed.folders : [],
        items: Array.isArray(parsed.items) ? parsed.items : [],
      };
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.statusCode === 404)) {
        return createEmptyStore();
      }
      console.error('Failed to read store, initializing empty store:', err);
      return createEmptyStore();
    }
  }

  getStore() {
    if (!this.storeCache) return createEmptyStore();
    return this.storeCache;
  }

  async saveStore(store) {
    this.storeCache = store;
    const payload = JSON.stringify(store, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      if (this.mode === 'azure') {
        const blob = this.containerClient.getBlockBlobClient(META_BLOB_NAME);
        await blob.upload(payload, Buffer.byteLength(payload, 'utf8'), {
          blobHTTPHeaders: { blobContentType: 'application/json; charset=utf-8' },
        });
      } else {
        await fsp.mkdir(DATA_DIR, { recursive: true });
        const tmp = `${STORE_PATH}.tmp`;
        await fsp.writeFile(tmp, payload, 'utf8');
        await fsp.rename(tmp, STORE_PATH);
      }
    });
    await this.writeQueue;
  }

  async putFile(courseId, relPath, localFilePath) {
    const safeRel = normalizeRelPath(relPath);
    if (!safeRel) throw new Error('Invalid file path');
    const contentType = getContentType(safeRel);
    const stat = await fsp.stat(localFilePath);

    if (this.mode === 'azure') {
      const blobName = `${courseId}/${safeRel}`;
      const blob = this.containerClient.getBlockBlobClient(blobName);
      await blob.uploadFile(localFilePath, {
        blobHTTPHeaders: { blobContentType: contentType },
      });
    } else {
      const target = path.join(FILES_DIR, courseId, ...safeRel.split('/'));
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.copyFile(localFilePath, target);
    }

    return { path: safeRel, size: stat.size, contentType };
  }

  async putBuffer(courseId, relPath, buffer) {
    const safeRel = normalizeRelPath(relPath);
    if (!safeRel) throw new Error('Invalid file path');
    const contentType = getContentType(safeRel);

    if (this.mode === 'azure') {
      const blobName = `${courseId}/${safeRel}`;
      const blob = this.containerClient.getBlockBlobClient(blobName);
      await blob.upload(buffer, buffer.length, {
        blobHTTPHeaders: { blobContentType: contentType },
      });
    } else {
      const target = path.join(FILES_DIR, courseId, ...safeRel.split('/'));
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.writeFile(target, buffer);
    }

    return { path: safeRel, size: buffer.length, contentType };
  }

  async listCourseFiles(courseId) {
    const results = [];
    if (this.mode === 'azure') {
      const prefix = `${courseId}/`;
      for await (const blob of this.containerClient.listBlobsFlat({ prefix })) {
        results.push({
          path: blob.name.slice(prefix.length),
          size: blob.properties.contentLength || 0,
        });
      }
      return results.sort((a, b) => a.path.localeCompare(b.path));
    }

    const baseDir = path.join(FILES_DIR, courseId);
    async function walk(dir) {
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile()) {
          const stat = await fsp.stat(full);
          results.push({
            path: path.relative(baseDir, full).replace(/\\/g, '/'),
            size: stat.size,
          });
        }
      }
    }
    await walk(baseDir);
    return results.sort((a, b) => a.path.localeCompare(b.path));
  }

  async deleteCourseFiles(courseId) {
    if (this.mode === 'azure') {
      const prefix = `${courseId}/`;
      const names = [];
      for await (const blob of this.containerClient.listBlobsFlat({ prefix })) {
        names.push(blob.name);
      }
      for (const name of names) {
        await this.containerClient.getBlockBlobClient(name).deleteIfExists();
      }
    } else {
      const baseDir = path.join(FILES_DIR, courseId);
      await fsp.rm(baseDir, { recursive: true, force: true });
    }
  }

  async serveContent(courseId, rawRelPath, req, res) {
    const safeRel = normalizeRelPath(rawRelPath);
    if (!safeRel) {
      res.status(400).send('Invalid path');
      return;
    }

    if (this.mode === 'azure') {
      if (AZURE_PUBLIC_BASE_URL) {
        const targetUrl = `${AZURE_PUBLIC_BASE_URL}/${encodeURIComponent(courseId)}/${encodePathSegments(safeRel)}`;
        res.redirect(302, targetUrl);
        return;
      }
      const blobName = `${courseId}/${safeRel}`;
      const blob = this.containerClient.getBlockBlobClient(blobName);
      let props;
      try {
        props = await blob.getProperties();
      } catch (err) {
        if (err && err.statusCode === 404) {
          res.status(404).send('File not found');
          return;
        }
        throw err;
      }

      const totalSize = props.contentLength || 0;
      const contentType = getContentType(safeRel);
      const rangeHeader = req.headers.range;

      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=300');

      if (rangeHeader && totalSize > 0) {
        const parsed = parseRange(rangeHeader, totalSize);
        if (!parsed) {
          res.setHeader('Content-Range', `bytes */${totalSize}`);
          res.status(416).end();
          return;
        }
        const { start, end } = parsed;
        const count = end - start + 1;
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', count);
        const dl = await blob.download(start, count);
        dl.readableStreamBody.on('error', () => res.destroy());
        dl.readableStreamBody.pipe(res);
      } else {
        if (totalSize > 0) res.setHeader('Content-Length', totalSize);
        const dl = await blob.download(0);
        dl.readableStreamBody.on('error', () => res.destroy());
        dl.readableStreamBody.pipe(res);
      }
      return;
    }

    // Local disk mode with full HTTP Range support
    const baseDir = path.resolve(FILES_DIR, courseId);
    const target = path.resolve(baseDir, ...safeRel.split('/'));
    if (!target.startsWith(baseDir + path.sep) && target !== baseDir) {
      res.status(403).send('Forbidden');
      return;
    }

    let stat;
    try {
      stat = await fsp.stat(target);
      if (!stat.isFile()) {
        res.status(404).send('Not found');
        return;
      }
    } catch {
      res.status(404).send('File not found');
      return;
    }

    const totalSize = stat.size;
    const contentType = getContentType(safeRel);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=60');

    const rangeHeader = req.headers.range;
    if (rangeHeader && totalSize > 0) {
      const parsed = parseRange(rangeHeader, totalSize);
      if (!parsed) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.status(416).end();
        return;
      }
      const { start, end } = parsed;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', end - start + 1);
      const stream = fs.createReadStream(target, { start, end });
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    } else {
      res.setHeader('Content-Length', totalSize);
      const stream = fs.createReadStream(target);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    }
  }
}

function parseRange(rangeHeader, totalSize) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(String(rangeHeader).trim());
  if (!match) return null;
  let start = match[1] ? parseInt(match[1], 10) : NaN;
  let end = match[2] ? parseInt(match[2], 10) : NaN;

  if (Number.isNaN(start) && Number.isNaN(end)) return null;
  if (Number.isNaN(start)) {
    start = Math.max(0, totalSize - end);
    end = totalSize - 1;
  } else if (Number.isNaN(end)) {
    end = totalSize - 1;
  }

  if (start >= totalSize || end >= totalSize || start > end || start < 0) {
    return null;
  }
  return { start, end };
}

function streamToString(readable) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    readable.on('data', (d) => chunks.push(d));
    readable.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    readable.on('error', reject);
  });
}

module.exports = {
  StorageService,
  normalizeRelPath,
  encodePathSegments,
  DATA_DIR,
};
