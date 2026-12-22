import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const XHS_COVERS_DIR = path.resolve(__dirname, '..', 'uploads', 'xhs-covers');
const MAX_COVER_BYTES = 5 * 1024 * 1024; // 5 MB

function isTestEnvironment() {
  return (
    process.env.NODE_ENV === 'test' ||
    process.execArgv.includes('--test') ||
    process.argv.some((a) => String(a).includes('.test.'))
  );
}

function detectImageExtension(buf) {
  if (!buf || buf.length < 12) return '';
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  // PNG
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return '.png';
  }
  // WEBP (RIFF....WEBP)
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return '.webp';
  }
  return '';
}

function findExistingCoverFile(hash) {
  for (const ext of ['.jpg', '.png', '.webp']) {
    const candidate = `xhs-${hash}${ext}`;
    if (fs.existsSync(path.join(XHS_COVERS_DIR, candidate))) {
      return `/uploads/xhs-covers/${candidate}`;
    }
  }
  return '';
}

/**
 * Mirrors a remote Xiaohongshu cover image into `server/uploads/xhs-covers/`
 * so archived note thumbnails never expire. Returns `/uploads/xhs-covers/...`
 * on success, or the original URL silently on any failure / test env.
 */
export async function mirrorXhsCoverToLocal(remoteUrl, { forceInTest = false } = {}) {
  const cleanUrl = String(remoteUrl || '').trim();
  if (!cleanUrl) return '';
  if (cleanUrl.startsWith('/uploads/')) return cleanUrl;
  if (!/^https?:\/\//i.test(cleanUrl)) return cleanUrl;

  const hash = crypto.createHash('sha1').update(cleanUrl).digest('hex').slice(0, 16);
  const existing = findExistingCoverFile(hash);
  if (existing) return existing;

  if (isTestEnvironment() && !forceInTest) {
    return cleanUrl;
  }

  try {
    const resp = await fetch(cleanUrl, {
      method: 'GET',
      headers: {
        Referer: 'https://www.xiaohongshu.com/',
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return cleanUrl;
    const contentLen = Number(resp.headers.get('content-length') || 0);
    if (contentLen > MAX_COVER_BYTES) return cleanUrl;

    const arrayBuf = await resp.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length === 0 || buf.length > MAX_COVER_BYTES) return cleanUrl;

    const ext = detectImageExtension(buf);
    if (!ext) return cleanUrl;

    if (!fs.existsSync(XHS_COVERS_DIR)) {
      fs.mkdirSync(XHS_COVERS_DIR, { recursive: true });
    }
    const fileName = `xhs-${hash}${ext}`;
    const targetPath = path.join(XHS_COVERS_DIR, fileName);
    const tmpPath = `${targetPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, buf);
    fs.renameSync(tmpPath, targetPath);
    return `/uploads/xhs-covers/${fileName}`;
  } catch {
    return cleanUrl;
  }
}

/**
 * Mirrors cover URLs across a list of note objects with bounded concurrency.
 * Sets `localCoverUrl` & updates `coverUrl`, preserving `originCoverUrl`.
 */
export async function mirrorNotesCovers(notes, { concurrency = 4, forceInTest = false } = {}) {
  if (!Array.isArray(notes) || notes.length === 0) return notes;
  const maxConc = Math.max(1, Math.min(8, Number(concurrency) || 4));
  let cursor = 0;

  async function worker() {
    while (cursor < notes.length) {
      const idx = cursor;
      cursor += 1;
      const note = notes[idx];
      if (!note || typeof note !== 'object') continue;
      if (note.localCoverUrl && String(note.localCoverUrl).startsWith('/uploads/xhs-covers/')) {
        note.coverUrl = note.localCoverUrl;
        continue;
      }
      const remote = String(note.originCoverUrl || note.coverUrl || '').trim();
      if (!remote || remote.startsWith('/uploads/')) continue;
      const mirrored = await mirrorXhsCoverToLocal(remote, { forceInTest });
      if (mirrored && mirrored.startsWith('/uploads/xhs-covers/')) {
        note.originCoverUrl = remote;
        note.localCoverUrl = mirrored;
        note.coverUrl = mirrored;
      }
    }
  }

  const workers = Array.from({ length: Math.min(maxConc, notes.length) }, () => worker());
  await Promise.all(workers);
  return notes;
}
