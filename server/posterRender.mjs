import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { resolveLocalUploadPath, UPLOADS_ROOT } from './mediaUpload.mjs';
import { sliceChars } from './utils/ids.mjs';

const FONT_STACK =
  "'Noto Sans CJK SC', 'Noto Sans SC', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function splitCoverLines(headline, maxCharsPerLine = 10) {
  const raw = String(headline || '无广开麦 / 说句大实话').trim();
  const explicit = raw
    .split(/[/\n｜|]/)
    .map((s) => s.trim())
    .filter(Boolean);

  const lines = [];
  for (const seg of explicit) {
    const chars = [...seg];
    if (chars.length <= maxCharsPerLine) {
      lines.push(seg);
    } else {
      for (let i = 0; i < chars.length; i += maxCharsPerLine) {
        lines.push(chars.slice(i, i + maxCharsPerLine).join(''));
        if (lines.length >= 3) break;
      }
    }
    if (lines.length >= 3) break;
  }
  return lines.length > 0 ? lines.slice(0, 3) : ['真实体验分享'];
}

function buildPhotoOverlaySvg({ lines, subline, authorHandle }) {
  const clippedSub = sliceChars(subline, 0, 20);
  const safeSub = escapeXml(clippedSub);
  const subLen = [...clippedSub].length;
  const subPillWidth = Math.min(780, Math.max(220, subLen * 32 + 64));
  const safeFooter = escapeXml(`${authorHandle || '@真实日常'}  ·  真实日常分享`);

  const headlineNodes = lines
    .map((line, idx) => {
      const y = 875 + idx * 92;
      return `<text x="56" y="${y}" fill="#FFFFFF" font-family="${FONT_STACK}" font-size="70" font-weight="800" letter-spacing="1">${escapeXml(line)}</text>`;
    })
    .join('\n');

  return Buffer.from(`<svg width="900" height="1200" viewBox="0 0 900 1200" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#111315" stop-opacity="0"/>
      <stop offset="45%" stop-color="#111315" stop-opacity="0.62"/>
      <stop offset="100%" stop-color="#111315" stop-opacity="0.95"/>
    </linearGradient>
  </defs>
  <rect x="0" y="460" width="900" height="740" fill="url(#scrim)"/>
  <rect x="52" y="52" width="236" height="62" rx="16" fill="#111315" fill-opacity="0.72"/>
  <circle cx="88" cy="83" r="8" fill="#E62E2D"/>
  <text x="110" y="93" fill="#FFFFFF" font-family="${FONT_STACK}" font-size="28" font-weight="700">实拍记录</text>
  <rect x="56" y="704" width="${subPillWidth}" height="64" rx="14" fill="#E62E2D"/>
  <text x="86" y="747" fill="#FFFFFF" font-family="${FONT_STACK}" font-size="30" font-weight="700">${safeSub}</text>
  ${headlineNodes}
  <text x="56" y="1146" fill="#FFFFFF" fill-opacity="0.82" font-family="${FONT_STACK}" font-size="28" font-weight="500">${safeFooter}</text>
</svg>`);
}

function buildEditorialCoverSvg({ lines, subline, authorHandle, theme }) {
  const isDark = theme === 'amber';
  const bg = isDark ? '#111315' : '#FFFFFF';
  const border = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(17,19,21,0.12)';
  const mainInk = isDark ? '#FFFFFF' : '#111315';
  const mutedInk = isDark ? 'rgba(255,255,255,0.68)' : '#616773';
  const pillBg = isDark ? '#E62E2D' : '#111315';

  const clippedSub = sliceChars(subline, 0, 20);
  const safeSub = escapeXml(clippedSub);
  const subLen = [...clippedSub].length;
  const subPillWidth = Math.min(760, Math.max(240, subLen * 34 + 72));
  const safeHandle = escapeXml(authorHandle || '@ShowMe创作者');

  const headlineNodes = lines
    .map((line, idx) => {
      const y = 390 + idx * 116;
      const color = idx === 0 ? '#E62E2D' : mainInk;
      return `<text x="78" y="${y}" fill="${color}" font-family="${FONT_STACK}" font-size="78" font-weight="800" letter-spacing="1">${escapeXml(line)}</text>`;
    })
    .join('\n');

  return Buffer.from(`<svg width="900" height="1200" viewBox="0 0 900 1200" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="900" height="1200" fill="${bg}"/>
  <rect x="38" y="38" width="824" height="1124" rx="22" fill="none" stroke="${border}" stroke-width="3"/>
  <circle cx="92" cy="116" r="10" fill="#E62E2D"/>
  <text x="116" y="128" fill="#E62E2D" font-family="${FONT_STACK}" font-size="32" font-weight="800">真实体验手记</text>
  <text x="748" y="128" fill="${mutedInk}" font-family="${FONT_STACK}" font-size="30" font-weight="600">1 / 4</text>
  <line x1="78" y1="176" x2="822" y2="176" stroke="${border}" stroke-width="2"/>
  ${headlineNodes}
  <rect x="78" y="790" width="${subPillWidth}" height="74" rx="16" fill="${pillBg}"/>
  <text x="112" y="838" fill="#FFFFFF" font-family="${FONT_STACK}" font-size="34" font-weight="700">${safeSub}</text>
  <line x1="78" y1="1024" x2="822" y2="1024" stroke="${border}" stroke-width="2"/>
  <text x="78" y="1096" fill="${mutedInk}" font-family="${FONT_STACK}" font-size="32" font-weight="600">${safeHandle}</text>
  <text x="688" y="1096" fill="${mutedInk}" font-family="${FONT_STACK}" font-size="32" font-weight="600">一线实测</text>
</svg>`);
}

export async function renderServerPoster({
  taskId,
  photoFilePath,
  headline,
  subline,
  authorHandle,
  theme,
}) {
  const postersDir = path.join(UPLOADS_ROOT, 'posters');
  await fs.promises.mkdir(postersDir, { recursive: true });

  const safeTask = String(taskId || 'note').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  const filename = `poster-${safeTask}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.jpg`;
  const filePath = path.join(postersDir, filename);

  const lines = splitCoverLines(headline, 10);
  const cleanSubline = String(subline || '真实实测 · 活人口语').trim();

  const hasPhoto = Boolean(photoFilePath && fs.existsSync(photoFilePath));
  if (hasPhoto) {
    try {
      const overlay = buildPhotoOverlaySvg({
        lines,
        subline: cleanSubline,
        authorHandle,
      });
      await sharp(photoFilePath)
        .rotate()
        .resize(900, 1200, { fit: 'cover', position: 'centre' })
        .composite([{ input: overlay, top: 0, left: 0 }])
        .jpeg({ quality: 90 })
        .toFile(filePath);
      return { url: `/uploads/posters/${filename}`, filePath };
    } catch (err) {
      console.warn('[posterRender] Photo composite failed, falling back to editorial cover:', err?.message);
    }
  }

  const svg = buildEditorialCoverSvg({
    lines,
    subline: cleanSubline,
    authorHandle,
    theme,
  });
  await sharp(svg).jpeg({ quality: 92 }).toFile(filePath);
  return { url: `/uploads/posters/${filename}`, filePath };
}

function wrapSlideText(text, maxChars = 17) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const chars = [...clean];
  const out = [];
  for (let i = 0; i < chars.length; i += maxChars) {
    out.push(chars.slice(i, i + maxChars).join(''));
    if (out.length >= 3) break;
  }
  return out;
}

export async function renderNoteSlideCard({
  postId,
  slideIndex = 2,
  totalSlides = 4,
  stepLabel = '要点拆解',
  cardTitle = '实测关键一步',
  bulletLines = [],
  authorHandle = '@ShowMe创作者',
}) {
  const postersDir = path.join(UPLOADS_ROOT, 'posters');
  await fs.promises.mkdir(postersDir, { recursive: true });

  const safePost = String(postId || 'note').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
  const filename = `slide-${safePost}-p${slideIndex}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}.jpg`;
  const filePath = path.join(postersDir, filename);

  const safeStep = escapeXml(sliceChars(String(stepLabel || `要点 0${slideIndex - 1}`), 0, 14));
  const titleLines = splitCoverLines(cardTitle, 11).slice(0, 2);
  const titleNodes = titleLines
    .map((line, idx) => {
      const y = 318 + idx * 82;
      return `<text x="78" y="${y}" fill="#111827" font-family="${FONT_STACK}" font-size="60" font-weight="800">${escapeXml(line)}</text>`;
    })
    .join('\n');

  const safeBullets = (Array.isArray(bulletLines) ? bulletLines : []).slice(0, 3);
  let cursorY = 486;
  const bulletNodes = safeBullets
    .map((item, idx) => {
      const wrapped = wrapSlideText(item, 17);
      const boxHeight = Math.max(122, wrapped.length * 46 + 48);
      const boxTop = cursorY;
      cursorY += boxHeight + 28;
      const linesSvg = wrapped
        .map(
          (l, lineIdx) =>
            `<text x="150" y="${boxTop + 58 + lineIdx * 46}" fill="#374151" font-family="${FONT_STACK}" font-size="34" font-weight="500">${escapeXml(l)}</text>`
        )
        .join('\n');
      return `<rect x="78" y="${boxTop}" width="744" height="${boxHeight}" rx="20" fill="#F7F8FA"/>
  <circle cx="116" cy="${boxTop + 48}" r="14" fill="#E62E2D"/>
  <text x="116" y="${boxTop + 56}" text-anchor="middle" fill="#FFFFFF" font-family="${FONT_STACK}" font-size="22" font-weight="700">${idx + 1}</text>
  ${linesSvg}`;
    })
    .join('\n');

  const safeHandle = escapeXml(sliceChars(String(authorHandle || '@ShowMe创作者'), 0, 22));
  const svg = Buffer.from(`<svg width="900" height="1200" viewBox="0 0 900 1200" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="900" height="1200" fill="#FFFFFF"/>
  <rect x="36" y="36" width="828" height="1128" rx="24" fill="none" stroke="#E5E7EB" stroke-width="3"/>
  <rect x="78" y="96" width="212" height="58" rx="29" fill="#E62E2D"/>
  <text x="184" y="135" text-anchor="middle" fill="#FFFFFF" font-family="${FONT_STACK}" font-size="28" font-weight="700">${safeStep}</text>
  <text x="822" y="136" text-anchor="end" fill="#6B7280" font-family="${FONT_STACK}" font-size="30" font-weight="600">${slideIndex} / ${totalSlides}</text>
  <line x1="78" y1="196" x2="822" y2="196" stroke="#F2F4F7" stroke-width="3"/>
  ${titleNodes}
  ${bulletNodes}
  <line x1="78" y1="1032" x2="822" y2="1032" stroke="#F2F4F7" stroke-width="3"/>
  <text x="78" y="1100" fill="#6B7280" font-family="${FONT_STACK}" font-size="30" font-weight="600">${safeHandle}</text>
  <text x="822" y="1100" text-anchor="end" fill="#9CA3AF" font-family="${FONT_STACK}" font-size="28" font-weight="500">图 ${slideIndex} · 建议按序发布</text>
</svg>`);

  await sharp(svg).jpeg({ quality: 90 }).toFile(filePath);
  return { url: `/uploads/posters/${filename}`, filePath };
}

/**
 * Generates (and disk-caches) a 900x1320 full-screen WeCom QR poster with a huge,
 * unmistakable top banner ("长按下方二维码 1 秒 -> 点识别图中二维码关注") baked directly
 * into the image so wx.previewImage displays the guidance clearly over WeChat's viewer.
 */
export async function ensureWecomGuidedQrPoster(pluginQrUrl) {
  const cleanUrl = String(pluginQrUrl || '').trim();
  if (!cleanUrl) return '';

  try {
    let qrBuf = null;
    let hashSeed = cleanUrl;
    const localPath = resolveLocalUploadPath(cleanUrl);
    if (localPath && fs.existsSync(localPath)) {
      const stat = await fs.promises.stat(localPath);
      hashSeed = `${localPath}:${stat.size}:${Math.floor(stat.mtimeMs)}`;
      qrBuf = await fs.promises.readFile(localPath);
    } else if (/^https?:\/\//i.test(cleanUrl)) {
      const resp = await fetch(cleanUrl, { signal: AbortSignal.timeout(10_000) });
      if (resp.ok) {
        qrBuf = Buffer.from(await resp.arrayBuffer());
      }
    }
    if (!qrBuf) return cleanUrl;

    const hash = crypto
      .createHash('sha1')
      .update(`wecom-guided-v3:${hashSeed}`)
      .digest('hex')
      .slice(0, 12);
    const postersDir = path.join(UPLOADS_ROOT, 'posters');
    await fs.promises.mkdir(postersDir, { recursive: true });
    const filename = `wecom-longpress-${hash}.jpg`;
    const filePath = path.join(postersDir, filename);
    const publicUrl = `/uploads/posters/${filename}`;

    if (fs.existsSync(filePath)) {
      return publicUrl;
    }

    const qrResized = await sharp(qrBuf)
      .resize(520, 520, {
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      })
      .png()
      .toBuffer();

    const bgSvg = Buffer.from(`<svg width="900" height="1320" viewBox="0 0 900 1320" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="900" height="1320" fill="#111827"/>
  <rect x="44" y="48" width="812" height="1224" rx="36" fill="#FFFFFF"/>
  <rect x="210" y="106" width="480" height="68" rx="34" fill="#FFF1F0"/>
  <text x="450" y="151" text-anchor="middle" fill="#E62E2D" font-family="${FONT_STACK}" font-size="30" font-weight="700">第 2 步 · 绑定你的「专属内容官」</text>
  <text x="450" y="264" text-anchor="middle" fill="#111827" font-family="${FONT_STACK}" font-size="64" font-weight="800">长按下方二维码 1 秒</text>
  <text x="450" y="346" text-anchor="middle" fill="#E62E2D" font-family="${FONT_STACK}" font-size="54" font-weight="800">点「识别图中二维码」关注</text>
  <text x="450" y="418" text-anchor="middle" fill="#4B5563" font-family="${FONT_STACK}" font-size="30" font-weight="500">关注后，你的专属内容官每天为你推送定制小红书笔记</text>
  <rect x="164" y="478" width="572" height="572" rx="28" fill="#F7F8FA" stroke="#E5E7EB" stroke-width="4"/>
  <rect x="114" y="1104" width="672" height="112" rx="22" fill="#ECFDF3"/>
  <text x="450" y="1152" text-anchor="middle" fill="#15803D" font-family="${FONT_STACK}" font-size="28" font-weight="700">无需存相册 · 关注瞬间后台自动解锁</text>
  <text x="450" y="1196" text-anchor="middle" fill="#15803D" font-family="${FONT_STACK}" font-size="26" font-weight="500">关注成功点左上角返回小程序，自动跳转解锁内容</text>
</svg>`);

    await sharp(bgSvg)
      .composite([{ input: qrResized, top: 504, left: 190 }])
      .jpeg({ quality: 92 })
      .toFile(filePath);

    return publicUrl;
  } catch (err) {
    console.warn('[posterRender] ensureWecomGuidedQrPoster failed:', err?.message);
    return cleanUrl;
  }
}
