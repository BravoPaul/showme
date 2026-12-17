import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const UPLOADS_ROOT = path.join(__dirname, 'uploads');

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15MB

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.silk': 'application/octet-stream',
};

const EXT_BY_MIME = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/webm': '.webm',
  'video/webm': '.webm',
  'audio/ogg': '.ogg',
};

function readRawBuffer(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_UPLOAD_BYTES) {
        reject(new Error('上传文件超过 15MB 限制'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseMultipartFile(buffer, boundary) {
  const boundaryBuf = Buffer.from(`--${boundary}`);
  const headerSep = Buffer.from('\r\n\r\n');
  let cursor = buffer.indexOf(boundaryBuf);

  while (cursor !== -1) {
    const partStart = cursor + boundaryBuf.length;
    if (buffer[partStart] === 45 && buffer[partStart + 1] === 45) {
      break; // closing --boundary--
    }
    const afterBoundary =
      buffer[partStart] === 13 && buffer[partStart + 1] === 10 ? partStart + 2 : partStart;
    const headerEnd = buffer.indexOf(headerSep, afterBoundary);
    if (headerEnd === -1) break;

    const headerStr = buffer.subarray(afterBoundary, headerEnd).toString('utf8');
    const bodyStart = headerEnd + headerSep.length;
    const nextBoundary = buffer.indexOf(boundaryBuf, bodyStart);
    if (nextBoundary === -1) break;

    let bodyEnd = nextBoundary;
    if (bodyEnd >= 2 && buffer[bodyEnd - 2] === 13 && buffer[bodyEnd - 1] === 10) {
      bodyEnd -= 2;
    }

    const filenameMatch = /filename="([^"]*)"/i.exec(headerStr);
    if (filenameMatch) {
      const contentTypeMatch = /content-type:\s*([^\r\n;]+)/i.exec(headerStr);
      return {
        originalName: filenameMatch[1] || '',
        mimeType: (contentTypeMatch?.[1] || 'application/octet-stream').trim().toLowerCase(),
        data: buffer.subarray(bodyStart, bodyEnd),
      };
    }

    cursor = nextBoundary;
  }

  return null;
}

const ALLOWED_CATEGORIES = new Set(['images', 'audio', 'posters', 'qrcodes']);

function resolveSafeExtension(originalName, mimeType, category) {
  const rawExt = path.extname(originalName || '').toLowerCase();
  const allowedImageExts = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
  const allowedAudioExts = new Set(['.mp3', '.m4a', '.aac', '.wav', '.webm', '.ogg', '.silk', '.amr']);
  const allowed = category === 'audio' ? allowedAudioExts : allowedImageExts;

  if (rawExt && allowed.has(rawExt)) return rawExt;
  const fromMime = EXT_BY_MIME[mimeType];
  if (fromMime && allowed.has(fromMime)) return fromMime;
  return category === 'audio' ? '.mp3' : '.jpg';
}

export async function handleMultipartUpload(req, category) {
  if (!ALLOWED_CATEGORIES.has(category)) {
    throw new Error('不支持的上传目录类型');
  }

  const contentType = String(req.headers['content-type'] || '');
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(contentType);
  if (!boundaryMatch) {
    throw new Error('请使用 multipart/form-data 上传文件');
  }
  const boundary = boundaryMatch[1] || boundaryMatch[2];
  const rawBuffer = await readRawBuffer(req);
  const parsed = parseMultipartFile(rawBuffer, boundary);

  if (!parsed || !parsed.data || parsed.data.length === 0) {
    throw new Error('未解析到有效的文件内容');
  }

  const targetDir = path.join(UPLOADS_ROOT, category);
  fs.mkdirSync(targetDir, { recursive: true });

  const ext = resolveSafeExtension(parsed.originalName, parsed.mimeType, category);
  const safeBaseHint =
    category === 'images' && /qrcode|violation/i.test(parsed.originalName) ? 'violation-' : '';
  const filename = `${safeBaseHint}${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const filePath = path.join(targetDir, filename);

  fs.writeFileSync(filePath, parsed.data);

  const resolvedMime = MIME_BY_EXT[ext] || parsed.mimeType || 'application/octet-stream';
  return {
    url: `/uploads/${category}/${filename}`,
    filePath,
    filename,
    originalName: parsed.originalName,
    size: parsed.data.length,
    mimeType: resolvedMime,
  };
}

export function saveBase64Upload({ base64Data, filename = '', mimeType = '', category = 'images' }) {
  if (!ALLOWED_CATEGORIES.has(category)) {
    throw new Error('不支持的上传目录类型');
  }
  const rawStr = String(base64Data || '').trim();
  if (!rawStr) {
    throw new Error('缺少 Base64 文件内容');
  }

  let detectedMime = String(mimeType || '').trim().toLowerCase();
  let pureBase64 = rawStr;
  const dataUriMatch = /^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/is.exec(rawStr);
  if (dataUriMatch) {
    if (!detectedMime) detectedMime = dataUriMatch[1].trim().toLowerCase();
    pureBase64 = dataUriMatch[2].trim();
  }
  pureBase64 = pureBase64.replace(/\s+/g, '');

  const buffer = Buffer.from(pureBase64, 'base64');
  if (!buffer || buffer.length === 0) {
    throw new Error('Base64 文件解码为空');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('上传文件超过 15MB 限制');
  }

  const targetDir = path.join(UPLOADS_ROOT, category);
  fs.mkdirSync(targetDir, { recursive: true });

  const ext = resolveSafeExtension(filename, detectedMime, category);
  const safeBaseHint =
    category === 'images' && /qrcode|violation/i.test(String(filename || '')) ? 'violation-' : '';
  const outFilename = `${safeBaseHint}${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const filePath = path.join(targetDir, outFilename);

  fs.writeFileSync(filePath, buffer);

  const resolvedMime = MIME_BY_EXT[ext] || detectedMime || 'application/octet-stream';
  return {
    url: `/uploads/${category}/${outFilename}`,
    filePath,
    filename: outFilename,
    originalName: String(filename || ''),
    size: buffer.length,
    mimeType: resolvedMime,
  };
}

export async function saveNormalizedJpgUpload({ base64Data, filename = 'slide.jpg' }) {
  const rawStr = String(base64Data || '').trim();
  if (!rawStr) {
    throw new Error('缺少图片 Base64 内容');
  }
  const dataUriMatch = /^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/is.exec(rawStr);
  const pureBase64 = (dataUriMatch ? dataUriMatch[2] : rawStr).replace(/\s+/g, '');
  const buffer = Buffer.from(pureBase64, 'base64');
  if (!buffer || buffer.length === 0) {
    throw new Error('图片解码为空');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('上传图片超过 15MB 限制');
  }

  const targetDir = path.join(UPLOADS_ROOT, 'images');
  fs.mkdirSync(targetDir, { recursive: true });
  const outFilename = `ops-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.jpg`;
  const filePath = path.join(targetDir, outFilename);

  await sharp(buffer)
    .rotate()
    .flatten({ background: '#FFFFFF' })
    .resize({ width: 1440, height: 1920, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toFile(filePath);

  const stat = fs.statSync(filePath);
  return {
    url: `/uploads/images/${outFilename}`,
    filePath,
    filename: outFilename,
    originalName: String(filename || ''),
    size: stat.size,
    mimeType: 'image/jpeg',
  };
}

export function resolveLocalUploadPath(uploadUrl) {
  if (!uploadUrl || typeof uploadUrl !== 'string') return null;
  const match = /^\/uploads\/(images|audio|posters|qrcodes)\/([^/?#]+)$/.exec(uploadUrl.trim());
  if (!match) return null;
  const [, category, rawName] = match;
  const safeName = path.basename(rawName);
  if (!safeName || safeName !== rawName) return null;
  const fullPath = path.join(UPLOADS_ROOT, category, safeName);
  return fs.existsSync(fullPath) ? fullPath : null;
}

export function serveUploadedFile(req, res, pathname) {
  const match = /^\/uploads\/(images|audio|posters|qrcodes)\/([^/]+)$/.exec(pathname);
  if (!match) return false;
  const [, category, rawName] = match;
  const decoded = decodeURIComponent(rawName);
  const safeName = path.basename(decoded);
  if (!safeName || safeName !== decoded) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '非法文件路径' }));
    return true;
  }

  const filePath = path.join(UPLOADS_ROOT, category, safeName);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '文件不存在' }));
    return true;
  }

  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
  const baseHeaders = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=86400',
  };

  const rangeHeader = String(req.headers.range || '').trim();
  const rangeMatch = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader);
  if (rangeMatch && totalSize > 0) {
    let start = rangeMatch[1] ? Number(rangeMatch[1]) : 0;
    let end = rangeMatch[2] ? Number(rangeMatch[2]) : totalSize - 1;
    if (!rangeMatch[1] && rangeMatch[2]) {
      const suffixLen = Number(rangeMatch[2]);
      start = Math.max(0, totalSize - suffixLen);
      end = totalSize - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || start > end) {
      res.writeHead(416, {
        ...baseHeaders,
        'Content-Range': `bytes */${totalSize}`,
      });
      res.end();
      return true;
    }
    end = Math.min(end, totalSize - 1);
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      'Content-Length': String(chunkSize),
    });
    if (req.method === 'HEAD') {
      res.end();
    } else {
      fs.createReadStream(filePath, { start, end }).pipe(res);
    }
    return true;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': String(totalSize),
  });
  if (req.method === 'HEAD') {
    res.end();
  } else {
    fs.createReadStream(filePath).pipe(res);
  }
  return true;
}
