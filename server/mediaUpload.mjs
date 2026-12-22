import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { HttpError } from './utils/http.mjs';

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
  '.amr': 'audio/amr',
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
  'audio/amr': '.amr',
};

function isValidImageMagic(buffer) {
  if (!buffer || buffer.length < 4) return false;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return true;
  }
  // GIF87a / GIF89a
  if (buffer.length >= 6) {
    const head6 = buffer.subarray(0, 6).toString('ascii');
    if (head6 === 'GIF87a' || head6 === 'GIF89a') return true;
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  return false;
}

function isValidAudioMagic(buffer) {
  if (!buffer || buffer.length < 4) return false;
  // Reject HTML / SVG / XML / script disguises
  const headText = buffer.subarray(0, Math.min(256, buffer.length)).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<!doctype') ||
    headText.startsWith('<html') ||
    headText.startsWith('<svg') ||
    headText.startsWith('<script') ||
    headText.startsWith('<?xml')
  ) {
    return false;
  }

  const ascii3 = buffer.subarray(0, 3).toString('ascii');
  const ascii4 = buffer.subarray(0, 4).toString('ascii');
  // ID3 tag (MP3)
  if (ascii3 === 'ID3') return true;
  // MP3 frame sync or ADTS AAC sync: 0xFF followed by 0xE0..0xFF
  if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return true;
  // OggS
  if (ascii4 === 'OggS') return true;
  // RIFF....WAVE
  if (
    buffer.length >= 12 &&
    ascii4 === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return true;
  }
  // MP4 / M4A: ....ftyp
  if (buffer.length >= 8 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') return true;
  // WebM / Matroska EBML header
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return true;
  }
  // AMR: #!AMR
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '#!AMR') return true;
  // SILK: #!SILK or \x02#!SILK
  if (
    (buffer.length >= 6 && buffer.subarray(0, 6).toString('ascii') === '#!SILK') ||
    (buffer.length >= 7 && buffer[0] === 0x02 && buffer.subarray(1, 7).toString('ascii') === '#!SILK')
  ) {
    return true;
  }
  return false;
}

export function validateUploadedMagicBytes(buffer, category) {
  if (category === 'audio') {
    if (!isValidAudioMagic(buffer)) {
      throw new HttpError(400, '不支持或无效的音频文件格式');
    }
    return;
  }
  if (!isValidImageMagic(buffer)) {
    throw new HttpError(400, '请上传有效的 JPG、PNG、WEBP 或 GIF 图片文件');
  }
}

function readRawBuffer(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('aborted', () => {
      fail(new HttpError(400, '上传在传输完成前中断'));
    });

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_UPLOAD_BYTES) {
        req.destroy();
        fail(new HttpError(413, '上传文件超过 15MB 限制'));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });

    req.on('error', (err) => fail(err));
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

const ALLOWED_CATEGORIES = new Set(['images', 'audio', 'posters', 'qrcodes', 'xhs-covers']);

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
    throw new HttpError(400, '不支持的上传目录类型');
  }

  const contentType = String(req.headers['content-type'] || '');
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(contentType);
  if (!boundaryMatch) {
    throw new HttpError(400, '请使用 multipart/form-data 上传文件');
  }
  const boundary = boundaryMatch[1] || boundaryMatch[2];
  const rawBuffer = await readRawBuffer(req);
  const parsed = parseMultipartFile(rawBuffer, boundary);

  if (!parsed || !parsed.data || parsed.data.length === 0) {
    throw new HttpError(400, '未解析到有效的文件内容');
  }

  validateUploadedMagicBytes(parsed.data, category);

  const targetDir = path.join(UPLOADS_ROOT, category);
  await fs.promises.mkdir(targetDir, { recursive: true });

  const ext = resolveSafeExtension(parsed.originalName, parsed.mimeType, category);
  const safeBaseHint =
    category === 'images' && /qrcode|violation/i.test(parsed.originalName) ? 'violation-' : '';
  const filename = `${safeBaseHint}${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const filePath = path.join(targetDir, filename);

  await fs.promises.writeFile(filePath, parsed.data);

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

export async function saveBase64Upload({
  base64Data,
  filename = '',
  mimeType = '',
  category = 'images',
}) {
  if (!ALLOWED_CATEGORIES.has(category)) {
    throw new HttpError(400, '不支持的上传目录类型');
  }
  const rawStr = String(base64Data || '').trim();
  if (!rawStr) {
    throw new HttpError(400, '缺少 Base64 文件内容');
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
    throw new HttpError(400, 'Base64 文件解码为空');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new HttpError(413, '上传文件超过 15MB 限制');
  }

  validateUploadedMagicBytes(buffer, category);

  const targetDir = path.join(UPLOADS_ROOT, category);
  await fs.promises.mkdir(targetDir, { recursive: true });

  const ext = resolveSafeExtension(filename, detectedMime, category);
  const safeBaseHint =
    category === 'images' && /qrcode|violation/i.test(String(filename || '')) ? 'violation-' : '';
  const outFilename = `${safeBaseHint}${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const filePath = path.join(targetDir, outFilename);

  await fs.promises.writeFile(filePath, buffer);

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
    throw new HttpError(400, '缺少图片 Base64 内容');
  }
  const dataUriMatch = /^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/is.exec(rawStr);
  const pureBase64 = (dataUriMatch ? dataUriMatch[2] : rawStr).replace(/\s+/g, '');
  const buffer = Buffer.from(pureBase64, 'base64');
  if (!buffer || buffer.length === 0) {
    throw new HttpError(400, '图片解码为空');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new HttpError(413, '上传图片超过 15MB 限制');
  }

  validateUploadedMagicBytes(buffer, 'images');

  const targetDir = path.join(UPLOADS_ROOT, 'images');
  await fs.promises.mkdir(targetDir, { recursive: true });
  const outFilename = `ops-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.jpg`;
  const filePath = path.join(targetDir, outFilename);

  await sharp(buffer)
    .rotate()
    .flatten({ background: '#FFFFFF' })
    .resize({ width: 1440, height: 1920, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toFile(filePath);

  const stat = await fs.promises.stat(filePath);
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
  const match = /^\/uploads\/(images|audio|posters|qrcodes|ai-images|xhs-covers)\/([^/?#]+)$/.exec(uploadUrl.trim());
  if (!match) return null;
  const [, category, rawName] = match;
  const safeName = path.basename(rawName);
  if (!safeName || safeName !== rawName) return null;
  const categoryDir = path.resolve(UPLOADS_ROOT, category);
  const fullPath = path.resolve(categoryDir, safeName);
  if (!fullPath.startsWith(categoryDir + path.sep)) return null;
  return fs.existsSync(fullPath) ? fullPath : null;
}

export function serveUploadedFile(req, res, pathname) {
  const match = /^\/uploads\/(images|audio|posters|qrcodes|ai-images|xhs-covers)\/([^/]+)$/.exec(pathname);
  if (!match) return false;
  const [, category, rawName] = match;

  let decoded;
  try {
    decoded = decodeURIComponent(rawName);
  } catch {
    res.writeHead(400, {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify({ error: '非法文件路径编码' }));
    return true;
  }

  const safeName = path.basename(decoded);
  if (!safeName || safeName !== decoded) {
    res.writeHead(400, {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify({ error: '非法文件路径' }));
    return true;
  }

  const categoryDir = path.resolve(UPLOADS_ROOT, category);
  const filePath = path.resolve(categoryDir, safeName);
  if (!filePath.startsWith(categoryDir + path.sep)) {
    res.writeHead(400, {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify({ error: '非法文件路径' }));
    return true;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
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
    'X-Content-Type-Options': 'nosniff',
  };

  const pipeFile = (streamOptions) => {
    const stream = fs.createReadStream(filePath, streamOptions);
    stream.on('error', (err) => {
      console.warn('[serveUploadedFile] stream error:', err?.message);
      if (!res.headersSent) {
        res.writeHead(500, {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        });
      }
      if (!res.writableEnded) {
        res.end();
      }
    });
    stream.pipe(res);
  };

  const rangeHeader = String(req.headers.range || '').trim();
  const rangeMatch = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader);
  if (rangeMatch && totalSize > 0) {
    if (!rangeMatch[1] && !rangeMatch[2]) {
      res.writeHead(416, {
        ...baseHeaders,
        'Content-Range': `bytes */${totalSize}`,
      });
      res.end();
      return true;
    }

    let start = rangeMatch[1] ? Number(rangeMatch[1]) : 0;
    let end = rangeMatch[2] ? Number(rangeMatch[2]) : totalSize - 1;
    if (!rangeMatch[1] && rangeMatch[2]) {
      const suffixLen = Number(rangeMatch[2]);
      if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
        res.writeHead(416, {
          ...baseHeaders,
          'Content-Range': `bytes */${totalSize}`,
        });
        res.end();
        return true;
      }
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
      pipeFile({ start, end });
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
    pipeFile();
  }
  return true;
}
