import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { chromium } from 'playwright-core';
import { resolveLocalUploadPath, UPLOADS_ROOT } from '../mediaUpload.mjs';
import { renderServerPoster } from '../posterRender.mjs';
import { sliceChars } from '../utils/ids.mjs';
import { generateAiImageAsset } from './aiImageGenService.mjs';
import { resolveExternalXhsCacheDir } from './externalXhsCacheService.mjs';

export const CARD_TEMPLATES = [
  {
    id: 'apple_notes_rich',
    label: '苹果备忘录·图文混排',
    description: '高还原 iOS 备忘录顶栏 + 荧光高亮要点 + 优雅内嵌实拍/产品图',
  },
  { id: 'provocation_poster', label: '挑事大字报', description: '白底双层粗黑描边居中大字' },
  { id: 'ios_memo_grey', label: '无顶栏备忘录灰卡', description: '#ECEEF0 圆角块 + 暖焦糖橙/浅蓝荧光条' },
  { id: 'red_black_ingredient', label: '红黑成分封面', description: '白底红黑双横条 + 官图 + 细红线要点' },
  { id: 'three_col_formula', label: '三栏公式卡', description: '荧光顶标 + 官图区 + 搭配/怎么用/总结' },
  { id: 'equal_quad_grid', label: '等大四宫格', description: '白底天蓝块 + 绝对等大 2×2 官图与短评' },
];

export const VISUAL_STYLE_PREFERENCE_OPTIONS = [
  { id: '', label: '由 AI 视觉导演自动判断（推荐）' },
  ...CARD_TEMPLATES,
  { id: 'raw_only', label: '纯实拍原图（无文字卡片）' },
];

export function isValidCardTemplateId(id) {
  const clean = String(id || '').trim();
  return CARD_TEMPLATES.some((t) => t.id === clean);
}

const CARD_FONT_STACK =
  "'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', 'Microsoft YaHei', sans-serif";

let browserInstance = null;
let browserLaunchPromise = null;
let idleCloseTimer = null;

function clearIdleTimer() {
  if (idleCloseTimer) {
    clearTimeout(idleCloseTimer);
    idleCloseTimer = null;
  }
}

function scheduleIdleClose() {
  clearIdleTimer();
  idleCloseTimer = setTimeout(() => {
    void closeVisualRendererBrowser();
  }, 45_000);
  if (typeof idleCloseTimer.unref === 'function') idleCloseTimer.unref();
}

export function resolveChromiumExecutablePath() {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH && fs.existsSync(process.env.PLAYWRIGHT_CHROMIUM_PATH)) {
    return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  }

  try {
    const pwExec = typeof chromium?.executablePath === 'function' ? chromium.executablePath() : '';
    if (pwExec && fs.existsSync(pwExec)) {
      return pwExec;
    }
  } catch {
    // fall through to manual cache scan
  }

  const cacheRoots = [
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'),
  ];
  for (const cacheRoot of cacheRoots) {
    if (!fs.existsSync(cacheRoot)) continue;
    try {
      const dirs = fs.readdirSync(cacheRoot).sort().reverse();
      for (const dir of dirs) {
        if (dir.startsWith('chromium_headless_shell-')) {
          const candidates = [
            path.join(cacheRoot, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
            path.join(cacheRoot, dir, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
            path.join(cacheRoot, dir, 'chrome-headless-shell-mac-x64', 'chrome-headless-shell'),
            path.join(cacheRoot, dir, 'chrome-linux', 'headless_shell'),
          ];
          for (const p of candidates) if (fs.existsSync(p)) return p;
        }
      }
      for (const dir of dirs) {
        if (dir.startsWith('chromium-')) {
          const candidates = [
            path.join(cacheRoot, dir, 'chrome-linux64', 'chrome'),
            path.join(cacheRoot, dir, 'chrome-linux', 'chrome'),
            path.join(cacheRoot, dir, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
            path.join(cacheRoot, dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
          ];
          for (const p of candidates) if (fs.existsSync(p)) return p;
        }
      }
    } catch {
      // fall through
    }
  }

  const systemCandidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];
  for (const p of systemCandidates) {
    if (fs.existsSync(p)) return p;
  }
  return '';
}

async function getBrowser() {
  if (browserInstance && browserInstance.isConnected()) {
    scheduleIdleClose();
    return browserInstance;
  }
  if (browserLaunchPromise) return browserLaunchPromise;

  const executablePath = resolveChromiumExecutablePath();
  if (!executablePath) return null;

  browserLaunchPromise = chromium
    .launch({
      executablePath,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    })
    .then((b) => {
      browserInstance = b;
      browserLaunchPromise = null;
      scheduleIdleClose();
      return b;
    })
    .catch(() => {
      browserLaunchPromise = null;
      return null;
    });

  return browserLaunchPromise;
}

export async function closeVisualRendererBrowser() {
  clearIdleTimer();
  const pending = browserLaunchPromise;
  browserLaunchPromise = null;
  if (pending) {
    try {
      const b = await pending;
      await b?.close();
    } catch {
      // ignore
    }
  }
  const b = browserInstance;
  browserInstance = null;
  if (b) {
    try {
      await b.close();
    } catch {
      // ignore
    }
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function toInlineDataUri(urlOrPath) {
  const raw = String(urlOrPath || '').trim();
  if (!raw) return '';
  if (raw.startsWith('data:image/')) return raw;
  let uploadCandidate = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (parsed.pathname.startsWith('/uploads/')) {
        uploadCandidate = parsed.pathname;
      } else {
        // Reject private/localhost SSRF; keep safe external HTTPS URL directly for Chromium
        const host = parsed.hostname.toLowerCase();
        if (
          parsed.protocol === 'https:' &&
          host !== 'localhost' &&
          host !== '0.0.0.0' &&
          host !== '[::1]' &&
          !host.startsWith('127.') &&
          !host.startsWith('10.') &&
          !host.startsWith('169.254.') &&
          !host.startsWith('192.168.') &&
          !/^172\.(1[6-9]|2\d|3[01])\./.test(host) &&
          !/^\[(fc|fd|fe80)/i.test(host)
        ) {
          return raw;
        }
        return '';
      }
    } catch {
      return '';
    }
  }
  if (uploadCandidate.startsWith('/xhs-cache-media/')) {
    const cacheDir = resolveExternalXhsCacheDir();
    if (!cacheDir) return '';
    const rel = uploadCandidate.slice('/xhs-cache-media/'.length);
    if (!rel || rel.includes('..') || rel.includes('\0')) return '';
    const mediaRoot = path.resolve(cacheDir, 'media');
    const localPath = path.resolve(mediaRoot, rel);
    if (!localPath.startsWith(mediaRoot + path.sep) || !fs.existsSync(localPath)) return '';
    try {
      const ext = path.extname(localPath).toLowerCase();
      const mime =
        ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      const b64 = (await fs.promises.readFile(localPath)).toString('base64');
      return `data:${mime};base64,${b64}`;
    } catch {
      return '';
    }
  }
  if (!uploadCandidate.startsWith('/uploads/')) {
    return '';
  }
  const localPath = resolveLocalUploadPath(uploadCandidate);
  if (!localPath || !fs.existsSync(localPath)) return '';
  try {
    const ext = path.extname(localPath).toLowerCase();
    const mime =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    const b64 = (await fs.promises.readFile(localPath)).toString('base64');
    return `data:${mime};base64,${b64}`;
  } catch {
    return '';
  }
}

function buildHtmlForTemplate({ templateId, payload, imageDataUris }) {
  const title = escapeHtml(sliceChars(payload?.title || '重点整理', 0, 26));
  const subtitle = escapeHtml(sliceChars(payload?.subtitle || '', 0, 40));
  const lines = (Array.isArray(payload?.lines) ? payload.lines : [])
    .map((l) => String(l || '').trim())
    .filter(Boolean)
    .slice(0, 8);
  const items = (Array.isArray(payload?.items) ? payload.items : []).slice(0, 4);
  const quantChips = (Array.isArray(payload?.quantChips) ? payload.quantChips : []).slice(0, 6);
  const handle = escapeHtml(sliceChars(payload?.authorHandle || '', 0, 22));
  const heroImg = imageDataUris[0] || '';

  const baseCss = `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 900px; height: 1200px; overflow: hidden; font-family: ${CARD_FONT_STACK}; }
  `;

  if (templateId === 'apple_notes_rich') {
    const noteLines = (
      Array.isArray(payload?.bullets) && payload.bullets.length > 0
        ? payload.bullets
        : lines
    )
      .map((l) => String(l || '').trim())
      .filter(Boolean)
      .slice(0, 7);
    const listStyle = payload?.listStyle === 'steps' ? 'steps' : 'bullets';
    const validPhotos = (Array.isArray(imageDataUris) ? imageDataUris : [])
      .filter(Boolean)
      .slice(0, 2);
    const hasPhotos = validPhotos.length > 0;
    const nowBj = new Date(Date.now() + 8 * 3600 * 1000);
    const dateLabel = escapeHtml(
      sliceChars(
        payload?.dateLabel ||
          `今天 ${String(nowBj.getUTCHours()).padStart(2, '0')}:${String(
            nowBj.getUTCMinutes()
          ).padStart(2, '0')}`,
        0,
        24
      )
    );
    const photoCaption = escapeHtml(sliceChars(payload?.photoCaption || '', 0, 36));
    const isWarningLine = (text) => /^(?:避坑|注意|禁忌|慎用|提醒|踩雷|别|不要|切忌)[：:\s]?/.test(text);
    const renderLine = (rawLine, idx) => {
      const cleaned = rawLine.replace(/^\s*(?:[•·○✓☑]|(?:\d+|[①②③④⑤⑥⑦])[.、)）]?)\s*/, '').trim() || rawLine;
      const safe = escapeHtml(sliceChars(cleaned, 0, 62));
      if (isWarningLine(cleaned)) {
        return `<div class="warn-box"><span class="warn-tag">避坑</span><span>${safe}</span></div>`;
      }
      const isHighlight = idx === 0;
      const isStep = listStyle === 'steps' || /^(?:\d+[.、]|[①②③④⑤⑥⑦])/.test(rawLine);
      if (isStep) {
        return `<div class="row"><span class="step-pill">${idx + 1}</span><span class="row-text ${isHighlight ? 'hl-yellow' : ''}">${safe}</span></div>`;
      }
      return `<div class="row"><span class="dot">${isHighlight ? '✓' : '○'}</span><span class="row-text ${isHighlight ? 'hl-yellow' : ''}">${safe}</span></div>`;
    };
    const topSplit = hasPhotos ? Math.min(2, noteLines.length) : noteLines.length;
    const topLinesHtml = noteLines.slice(0, topSplit).map((l, i) => renderLine(l, i)).join('');
    const bottomLinesHtml = hasPhotos
      ? noteLines.slice(topSplit).map((l, i) => renderLine(l, i + topSplit)).join('')
      : '';
    const photosHtml =
      validPhotos.length === 1
        ? `<div class="photo-block">
            <div class="photo-single"><img src="${validPhotos[0]}" alt="实拍附件"/></div>
            ${photoCaption ? `<div class="photo-cap">${photoCaption}</div>` : ''}
          </div>`
        : validPhotos.length >= 2
          ? `<div class="photo-block">
              <div class="photo-pair">
                <div class="photo-cell"><img src="${validPhotos[0]}" alt="实拍图1"/></div>
                <div class="photo-cell"><img src="${validPhotos[1]}" alt="实拍图2"/></div>
              </div>
              ${photoCaption ? `<div class="photo-cap">${photoCaption}</div>` : ''}
            </div>`
          : '';
    const lineFontSize = hasPhotos ? (noteLines.length >= 6 ? 27 : 30) : noteLines.length >= 6 ? 31 : 34;
    const rowGap = hasPhotos ? 16 : 24;
    return `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}
      body { background: #FCFCFA; display: flex; flex-direction: column; color: #1C1C1E; }
      .ios-nav { height: 84px; padding: 20px 36px 0; display: flex; align-items: center; justify-content: space-between; border-bottom: 1.5px solid #EFECE6; background: #FCFCFA; flex-shrink: 0; }
      .nav-back { display: flex; align-items: center; gap: 6px; font-size: 28px; font-weight: 500; color: #D49B00; letter-spacing: -0.3px; }
      .nav-icons { display: flex; align-items: center; gap: 24px; color: #D49B00; }
      .nav-icons svg { width: 32px; height: 32px; stroke: #D49B00; fill: none; stroke-width: 2.1; stroke-linecap: round; stroke-linejoin: round; }
      .stamp { text-align: center; font-size: 22px; color: #9CA3AF; font-weight: 500; padding: 18px 0 8px; letter-spacing: 0.3px; }
      .content { flex: 1; padding: 14px 54px 40px; display: flex; flex-direction: column; justify-content: flex-start; gap: ${hasPhotos ? 18 : 24}px; }
      .note-title { font-size: 46px; font-weight: 800; color: #111827; line-height: 1.28; letter-spacing: -0.6px; }
      .note-sub { font-size: 24px; font-weight: 600; color: #6B7280; background: #F4F2EC; display: inline-block; align-self: flex-start; padding: 7px 16px; border-radius: 10px; }
      .list { display: flex; flex-direction: column; gap: ${rowGap}px; }
      .row { display: flex; align-items: flex-start; gap: 14px; font-size: ${lineFontSize}px; line-height: 1.48; font-weight: 500; color: #1F2937; }
      .dot { width: 30px; height: 30px; flex-shrink: 0; margin-top: 6px; border-radius: 999px; border: 2.5px solid #D49B00; color: #D49B00; font-size: 18px; font-weight: 900; display: flex; align-items: center; justify-content: center; }
      .step-pill { width: 34px; height: 34px; flex-shrink: 0; margin-top: 5px; border-radius: 9px; background: #FEF08A; color: #854D0E; font-size: 21px; font-weight: 900; display: flex; align-items: center; justify-content: center; }
      .row-text { flex: 1; }
      .hl-yellow { background: linear-gradient(transparent 54%, #FEF08A 54%); padding: 0 3px; font-weight: 700; color: #111827; }
      .warn-box { display: flex; align-items: flex-start; gap: 12px; background: #FFFBEB; border-left: 5px solid #D97706; border-radius: 10px; padding: 14px 18px; font-size: ${Math.max(24, lineFontSize - 3)}px; line-height: 1.44; color: #92400E; font-weight: 600; }
      .warn-tag { background: #F59E0B; color: #FFFFFF; font-size: 19px; font-weight: 800; padding: 3px 10px; border-radius: 6px; flex-shrink: 0; margin-top: 2px; }
      .photo-block { display: flex; flex-direction: column; gap: 8px; margin: 2px 0; }
      .photo-single { width: 100%; height: 336px; border-radius: 18px; overflow: hidden; border: 1.5px solid #E7E5E0; background: #F3F4F6; }
      .photo-single img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .photo-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
      .photo-cell { height: 286px; border-radius: 16px; overflow: hidden; border: 1.5px solid #E7E5E0; background: #F3F4F6; }
      .photo-cell img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .photo-cap { font-size: 20px; color: #6B7280; text-align: center; font-weight: 500; }
      .chips { display: flex; flex-wrap: wrap; gap: 10px; margin-top: auto; padding-top: 6px; }
      .chip { background: #FEF9C3; color: #854D0E; border: 1px solid #FDE68A; font-size: 21px; font-weight: 700; padding: 7px 14px; border-radius: 9px; }
      .foot { display: flex; justify-content: space-between; align-items: center; padding: 14px 54px 28px; border-top: 1px dashed #E7E5E0; font-size: 21px; color: #9CA3AF; font-weight: 600; flex-shrink: 0; }
      .foot-dots { display: flex; gap: 7px; }
      .foot-dots span { width: 8px; height: 8px; border-radius: 999px; background: #E5E7EB; }
      .foot-dots span:first-child { width: 22px; background: #D49B00; }
    </style></head><body>
      <div class="ios-nav">
        <div class="nav-back">
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#D49B00" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
          <span>备忘录</span>
        </div>
        <div class="nav-icons">
          <svg viewBox="0 0 24 24"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
          <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="1.2" fill="#D49B00"/><circle cx="8" cy="12" r="1.2" fill="#D49B00"/><circle cx="16" cy="12" r="1.2" fill="#D49B00"/></svg>
        </div>
      </div>
      <div class="stamp">${dateLabel}</div>
      <div class="content">
        <div class="note-title">${title}</div>
        ${subtitle ? `<div class="note-sub">${subtitle}</div>` : ''}
        ${topLinesHtml ? `<div class="list">${topLinesHtml}</div>` : ''}
        ${photosHtml}
        ${bottomLinesHtml ? `<div class="list">${bottomLinesHtml}</div>` : ''}
        ${quantChips.length > 0 ? `<div class="chips">${quantChips.map((c) => `<span class="chip">${escapeHtml(c)}</span>`).join('')}</div>` : ''}
      </div>
      <div class="foot">
        <div class="foot-dots"><span></span><span></span><span></span></div>
        <span>${handle || '收藏备用'}</span>
      </div>
    </body></html>`;
  }

  if (templateId === 'provocation_poster') {
    const rawTitle = sliceChars(payload?.title || '重点整理', 0, 26);
    const splitLines = lines.length >= 2 ? lines.slice(0, 3) : rawTitle.split(/[/／\n]/).slice(0, 3);
    const displayLines = (splitLines.length > 0 ? splitLines : [rawTitle]).map((l) =>
      escapeHtml(sliceChars(String(l || '').trim(), 0, 12))
    );
    return `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}
      body { background: #FFFFFF; display: flex; flex-direction: column; justify-content: center; align-items: center; padding: 72px; text-align: center; }
      .line { font-size: 92px; font-weight: 900; line-height: 1.24; color: #FFFFFF; -webkit-text-stroke: 8px #0F172A; paint-order: stroke fill; letter-spacing: 2px; margin: 12px 0; }
      .line.accent { color: #111111; -webkit-text-stroke: 0; }
      .sub { margin-top: 42px; font-size: 32px; font-weight: 700; color: #475569; letter-spacing: 1px; }
    </style></head><body>
      ${displayLines.map((l, i) => `<div class="line ${i === 1 ? 'accent' : ''}">${l}</div>`).join('')}
      ${subtitle ? `<div class="sub">${subtitle}</div>` : ''}
    </body></html>`;
  }

  if (templateId === 'red_black_ingredient') {
    const listHtml = lines
      .slice(0, 6)
      .map((l, i) => `<span class="ing">${escapeHtml(l)}${i < Math.min(lines.length, 6) - 1 ? ' · ' : ''}</span>`)
      .join('');
    return `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}
      body { background: #FFFFFF; padding: 54px 56px; display: flex; flex-direction: column; justify-content: space-between; }
      .red-bar { background: #D92B2B; color: #FFFFFF; font-size: 54px; font-weight: 900; padding: 20px 28px; display: inline-block; align-self: flex-start; border-radius: 6px; letter-spacing: 1px; }
      .black-bar { background: #111111; color: #FFFFFF; font-size: 34px; font-weight: 700; padding: 14px 24px; margin-top: 14px; display: inline-block; align-self: flex-start; border-radius: 4px; }
      .hero { flex: 1; display: flex; align-items: center; justify-content: center; margin: 30px 0; background: #F8FAFC; border-radius: 18px; overflow: hidden; }
      .hero img { max-width: 100%; max-height: 100%; object-fit: contain; }
      .hero-placeholder { font-size: 36px; font-weight: 800; color: #94A3B8; padding: 48px; text-align: center; line-height: 1.5; }
      .footer { border-top: 3px solid #D92B2B; padding-top: 22px; }
      .footer-label { font-size: 28px; font-weight: 900; color: #111111; margin-bottom: 10px; }
      .ing-wrap { font-size: 24px; color: #334155; line-height: 1.65; font-weight: 600; }
      .chips { margin-top: 14px; display: flex; flex-wrap: wrap; gap: 10px; }
      .chip { background: #FFF1F2; color: #BE123C; font-size: 22px; font-weight: 700; padding: 6px 14px; border-radius: 6px; }
    </style></head><body>
      <div style="display:flex;flex-direction:column;">
        <div class="red-bar">${title}</div>
        ${subtitle ? `<div class="black-bar">${subtitle}</div>` : ''}
      </div>
      <div class="hero">
        ${
          heroImg
            ? `<img src="${heroImg}" alt="产品官图"/>`
            : `<div class="hero-placeholder">${lines.slice(0, 3).map((l) => escapeHtml(l)).join('<br/>') || title}</div>`
        }
      </div>
      <div class="footer">
        <div class="footer-label">核心参数与要点：</div>
        <div class="ing-wrap">${listHtml || escapeHtml(subtitle || title)}</div>
        ${quantChips.length > 0 ? `<div class="chips">${quantChips.map((c) => `<span class="chip">${escapeHtml(c)}</span>`).join('')}</div>` : ''}
      </div>
    </body></html>`;
  }

  if (templateId === 'three_col_formula') {
    const rawColA = String(payload?.colPair || lines[0] || '精简打底 + 核心单品');
    const colA = escapeHtml(rawColA);
    const colAShort = escapeHtml(sliceChars(rawColA, 0, 14));
    const colB = escapeHtml(payload?.colUsage || lines[1] || '先轻后重，按肤感适量涂抹');
    const colC = escapeHtml(payload?.colSummary || lines[2] || '先局部测试再全脸，避免盲目叠加');
    return `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}
      body { background: #FFFFFF; padding: 52px; display: flex; flex-direction: column; gap: 28px; }
      .banner { background: #FDE047; color: #111111; font-size: 48px; font-weight: 900; padding: 18px 26px; border-radius: 10px; line-height: 1.25; }
      .sub-banner { background: #991B1B; color: #FFFFFF; font-size: 28px; font-weight: 700; padding: 10px 22px; border-radius: 6px; align-self: flex-start; margin-top: -12px; }
      .media-row { display: flex; align-items: center; justify-content: center; gap: 28px; min-height: 360px; background: #F8FAFC; border-radius: 16px; padding: 24px; }
      .media-box { flex: 1; height: 300px; background: #FFFFFF; border-radius: 12px; border: 2px dashed #CBD5E1; display: flex; align-items: center; justify-content: center; overflow: hidden; padding: 12px; }
      .media-box img { max-width: 100%; max-height: 100%; object-fit: contain; }
      .plus { font-size: 56px; font-weight: 900; color: #0F172A; }
      .formula-card { flex: 1; background: #E0F2FE; border-radius: 18px; padding: 34px 36px; display: flex; flex-direction: column; justify-content: space-between; gap: 20px; }
      .row { font-size: 31px; color: #0F172A; line-height: 1.5; }
      .row strong { color: #0369A1; font-weight: 900; margin-right: 8px; }
      .handle { text-align: right; font-size: 24px; color: #64748B; font-weight: 600; }
    </style></head><body>
      <div class="banner">${title}</div>
      ${subtitle ? `<div class="sub-banner">${subtitle}</div>` : ''}
      <div class="media-row">
        <div class="media-box">${imageDataUris[0] ? `<img src="${imageDataUris[0]}" />` : `<div style="font-size:28px;font-weight:700;color:#475569;text-align:center;">${colAShort}</div>`}</div>
        ${imageDataUris[1] ? `<div class="plus">+</div><div class="media-box"><img src="${imageDataUris[1]}" /></div>` : ''}
      </div>
      <div class="formula-card">
        <div class="row"><strong>搭配：</strong>${colA}</div>
        <div class="row"><strong>怎么用：</strong>${colB}</div>
        <div class="row"><strong>总结：</strong>${colC}</div>
      </div>
      ${handle ? `<div class="handle">${handle}</div>` : ''}
    </body></html>`;
  }

  if (templateId === 'equal_quad_grid') {
    const colors = ['#FEF08A', '#BBF7D0', '#FBCFE8', '#BAE6FD'];
    const cards = (items.length > 0 ? items : lines.slice(0, 4).map((t) => ({ name: t, note: '' })))
      .slice(0, 4);
    while (cards.length < 4) cards.push({ name: '待补产品/要点', note: '' });
    return `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}
      body { background: #FFFFFF; padding: 48px; display: flex; flex-direction: column; gap: 26px; }
      .head { text-align: center; }
      .title { font-size: 56px; font-weight: 900; color: #0F172A; letter-spacing: 1px; }
      .pill { display: inline-block; margin-top: 12px; background: #AEE4FA; color: #0F172A; font-size: 32px; font-weight: 800; padding: 8px 26px; border-radius: 12px; }
      .grid { flex: 1; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; gap: 22px; }
      .cell { background: #F8FAFC; border: 2px solid #E2E8F0; border-radius: 16px; padding: 20px; display: flex; flex-direction: column; align-items: center; justify-content: space-between; overflow: hidden; }
      .img-wrap { width: 100%; height: 220px; display: flex; align-items: center; justify-content: center; background: #FFFFFF; border-radius: 12px; overflow: hidden; }
      .img-wrap img { max-width: 100%; max-height: 100%; object-fit: contain; }
      .name { margin-top: 12px; font-size: 26px; font-weight: 800; color: #0F172A; text-align: center; line-height: 1.3; }
      .note { margin-top: 8px; padding: 8px 12px; border-radius: 8px; font-size: 21px; font-weight: 600; color: #1E293B; text-align: center; line-height: 1.38; width: 100%; }
    </style></head><body>
      <div class="head">
        <div class="title">${title}</div>
        ${subtitle ? `<div class="pill">${subtitle}</div>` : ''}
      </div>
      <div class="grid">
        ${cards
          .map(
            (c, i) => `<div class="cell">
              <div class="img-wrap">${
                imageDataUris[i]
                  ? `<img src="${imageDataUris[i]}" />`
                  : `<span style="font-size:44px;font-weight:900;color:#CBD5E1;">0${i + 1}</span>`
              }</div>
              <div class="name">${escapeHtml(sliceChars(typeof c === 'string' ? c : String(c?.name || c?.title || ''), 0, 14))}</div>
              ${c?.note ? `<div class="note" style="background:${colors[i % 4]};">${escapeHtml(sliceChars(String(c.note), 0, 32))}</div>` : ''}
            </div>`
          )
          .join('')}
      </div>
    </body></html>`;
  }

  // Default: ios_memo_grey (No top bar, no timestamp, #ECEEF0 card + warm caramel orange highlight)
  const bodyHtml = lines
    .map((line, i) => {
      const hl = i === 0 ? 'mark-orange' : i === lines.length - 1 ? 'mark-blue' : '';
      return `<p class="p"><span class="${hl}">${escapeHtml(line)}</span></p>`;
    })
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}
    body { background: #F4F5F7; padding: 56px 50px; display: flex; flex-direction: column; justify-content: center; }
    .card { background: #ECEEF0; border-radius: 28px; padding: 62px 54px; display: flex; flex-direction: column; gap: 30px; min-height: 980px; justify-content: center; }
    .t { font-size: 54px; font-weight: 900; color: #111827; line-height: 1.3; letter-spacing: -0.5px; }
    .sub { font-size: 28px; font-weight: 700; color: #64748B; }
    .p { font-size: 35px; color: #1F2937; line-height: 1.62; font-weight: 500; }
    .mark-orange { background: linear-gradient(transparent 58%, #FDBA74 58%); padding: 0 4px; font-weight: 700; }
    .mark-blue { background: linear-gradient(transparent 58%, #BAE6FD 58%); padding: 0 4px; font-weight: 700; }
    .chips { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 8px; }
    .chip { background: #FFFFFF; color: #334155; font-size: 23px; font-weight: 700; padding: 8px 16px; border-radius: 10px; }
    .foot { margin-top: 16px; font-size: 24px; color: #6B7280; font-weight: 600; text-align: right; }
  </style></head><body>
    <div class="card">
      <div class="t">${title}</div>
      ${subtitle ? `<div class="sub">${subtitle}</div>` : ''}
      ${bodyHtml}
      ${quantChips.length > 0 ? `<div class="chips">${quantChips.map((c) => `<span class="chip">${escapeHtml(c)}</span>`).join('')}</div>` : ''}
      ${handle ? `<div class="foot">${handle}</div>` : ''}
    </div>
  </body></html>`;
}

export async function renderHtmlCardToImage({
  templateId = 'ios_memo_grey',
  payload = {},
  postId = 'note',
  slideIndex = 1,
} = {}) {
  const postersDir = path.join(UPLOADS_ROOT, 'posters');
  await fs.promises.mkdir(postersDir, { recursive: true });
  const safePost = String(postId || 'note').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
  const safeTemplate = String(templateId || 'card').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  const filename = `card-${safePost}-${safeTemplate}-p${slideIndex}-${Date.now()}-${crypto
    .randomBytes(2)
    .toString('hex')}.jpg`;
  const filePath = path.join(postersDir, filename);

  const imgList = Array.isArray(payload?.imageUrls) ? payload.imageUrls.slice(0, 4) : [];
  const imageDataUris = await Promise.all(imgList.map((u) => toInlineDataUri(u)));
  const html = buildHtmlForTemplate({ templateId, payload, imageDataUris });

  const fallbackRender = async () => {
    const fb = await renderServerPoster({
      taskId: `${safePost}-fb`,
      headline: payload?.title || '重点整理',
      subline: payload?.subtitle || '',
      authorHandle: payload?.authorHandle || '',
      slideIndex,
      totalSlides: Math.max(slideIndex, 1),
    });
    return { ...fb, renderer: 'sharp_fallback', templateId };
  };

  const browser = await getBrowser();
  if (!browser) {
    return fallbackRender();
  }

  let context = null;
  try {
    context = await browser.newContext({
      viewport: { width: 900, height: 1200 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: 'load', timeout: 10_000 });
    await page.screenshot({ path: filePath, type: 'jpeg', quality: 92 });
    scheduleIdleClose();
    return {
      url: `/uploads/posters/${filename}`,
      filePath,
      renderer: 'playwright',
      templateId,
    };
  } catch (err) {
    console.warn('[visualCardRenderer] Playwright render failed, falling back to sharp:', err?.message || err);
    return fallbackRender();
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
  }
}

export async function renderDualVerticalCollage({
  topPhotoPath,
  bottomPhotoPath,
  postId = 'note',
} = {}) {
  if (!topPhotoPath || !bottomPhotoPath || !fs.existsSync(topPhotoPath) || !fs.existsSync(bottomPhotoPath)) {
    throw new Error('双格拼图缺少有效本地图片');
  }
  const postersDir = path.join(UPLOADS_ROOT, 'posters');
  await fs.promises.mkdir(postersDir, { recursive: true });
  const safePost = String(postId || 'note').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
  const filename = `collage-${safePost}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}.jpg`;
  const filePath = path.join(postersDir, filename);

  const topBuf = await sharp(topPhotoPath)
    .rotate()
    .resize(900, 600, { fit: 'cover', position: 'centre' })
    .toBuffer();
  const bottomBuf = await sharp(bottomPhotoPath)
    .rotate()
    .resize(900, 600, { fit: 'cover', position: 'centre' })
    .toBuffer();

  // Strictly zero text, zero sticker, seamless 3:4 raw collage
  await sharp({
    create: { width: 900, height: 1200, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .composite([
      { input: topBuf, top: 0, left: 0 },
      { input: bottomBuf, top: 600, left: 0 },
    ])
    .jpeg({ quality: 92 })
    .toFile(filePath);

  return {
    url: `/uploads/posters/${filename}`,
    filePath,
    renderer: 'sharp_collage',
    isAiGenerated: false,
  };
}

export async function assembleVisualStream({
  productionSpec,
  geneCard,
  factPack,
  draft,
  submissionImages = [],
  postId = 'note',
  creatorHandle = '',
  integrationConfig = {},
  allowAiImageFallback = false,
} = {}) {
  const track = productionSpec?.visualTrack || geneCard?.visualTrack || 'code_plus_raw';
  const templateId =
    productionSpec?.cardTemplateId && productionSpec.cardTemplateId !== 'none'
      ? productionSpec.cardTemplateId
      : geneCard?.cardTemplateId && geneCard.cardTemplateId !== 'none'
        ? geneCard.cardTemplateId
        : 'ios_memo_grey';

  const cleanSubImages = (Array.isArray(submissionImages) ? submissionImages : []).filter(Boolean);
  const officialImages = (Array.isArray(factPack?.productImageUrls) ? factPack.productImageUrls : []).filter(Boolean);
  const isAd = Boolean(productionSpec?.isAd);
  const visualItems = [];

  // Track 1: Zero-text raw camera photos (NEVER stamp text on real photos!)
  if (track === 'raw_photos' || track === 'video_frame') {
    for (const url of cleanSubImages) {
      visualItems.push({ url, source: 'raw_photo', isAiGenerated: false, templateId: 'none' });
    }
    return { imageUrls: visualItems.map((v) => v.url), visualItems };
  }

  // Track 2: Provocation poster or seamless 2-photo vertical collage
  if (track === 'poster_or_collage') {
    if (cleanSubImages.length >= 2 && templateId === 'none') {
      const topPath = resolveLocalUploadPath(cleanSubImages[0]);
      const botPath = resolveLocalUploadPath(cleanSubImages[1]);
      if (topPath && botPath && fs.existsSync(topPath) && fs.existsSync(botPath)) {
        try {
          const col = await renderDualVerticalCollage({
            topPhotoPath: topPath,
            bottomPhotoPath: botPath,
            postId,
          });
          visualItems.push({
            url: col.url,
            source: 'raw_collage',
            isAiGenerated: false,
            templateId: 'collage_2',
          });
          const extraLimit = Math.max(0, Number(productionSpec?.targetImageCount || geneCard?.targetImageCount || 4) - 1);
          for (const extraUrl of cleanSubImages.slice(2, 2 + extraLimit)) {
            visualItems.push({ url: extraUrl, source: 'raw_photo', isAiGenerated: false, templateId: 'none' });
          }
          return { imageUrls: visualItems.map((v) => v.url), visualItems };
        } catch (err) {
          console.warn('[visualCardRenderer] collage failed, falling back to raw photos:', err?.message || err);
          for (const u of cleanSubImages.slice(0, Number(productionSpec?.targetImageCount || 6))) {
            visualItems.push({ url: u, source: 'raw_photo', isAiGenerated: false, templateId: 'none' });
          }
          return { imageUrls: visualItems.map((v) => v.url), visualItems };
        }
      }
    }
    const lines = String(draft?.coverHeadline || draft?.title || '')
      .split(/[/／\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const card = await renderHtmlCardToImage({
      templateId: templateId === 'none' ? 'provocation_poster' : templateId,
      payload: {
        title: draft?.title || '',
        subtitle: factPack?.matchedSkuNames?.[0] || '',
        lines,
        quantChips: factPack?.quantitativeParams?.slice(0, 4) || [],
        imageUrls: officialImages,
        authorHandle: creatorHandle,
      },
      postId,
      slideIndex: 1,
    });
    visualItems.push({
      url: card.url,
      source: 'code_card',
      isAiGenerated: false,
      templateId: card.templateId,
      renderer: card.renderer,
    });
    for (const rawUrl of cleanSubImages) {
      visualItems.push({ url: rawUrl, source: 'raw_photo', isAiGenerated: false, templateId: 'none' });
    }
    return { imageUrls: visualItems.map((v) => v.url), visualItems };
  }

  // Track 3: Pure code cards (P-A) or Code cover + Zero-text raw photos (P-B)
  const bodyLines = String(draft?.body || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .slice(0, 6);
  const coverLines =
    bodyLines.length > 0
      ? bodyLines
      : [
          ...(factPack?.counterIntuitiveTips || []).slice(0, 3),
          ...(factPack?.quantitativeParams || []).slice(0, 3),
        ].slice(0, 5);

  const card1 = await renderHtmlCardToImage({
    templateId,
    payload: {
      title: draft?.title || '实测重点',
      subtitle: draft?.coverHeadline?.replace(/[/／]/g, ' · ') || factPack?.matchedSkuNames?.[0] || '',
      lines: coverLines,
      quantChips: factPack?.quantitativeParams?.slice(0, 4) || [],
      imageUrls: officialImages.length > 0 ? officialImages : [],
      authorHandle: creatorHandle,
    },
    postId,
    slideIndex: 1,
  });
  visualItems.push({
    url: card1.url,
    source: 'code_card',
    isAiGenerated: false,
    templateId: card1.templateId,
    renderer: card1.renderer,
  });

  // Always keep real submitted photos 100% raw & zero-text!
  for (const rawUrl of cleanSubImages) {
    visualItems.push({ url: rawUrl, source: 'raw_photo', isAiGenerated: false, templateId: 'none' });
  }

  // Optional AI image fallback: ONLY non-ad, no raw photos submitted, explicitly allowed & enabled
  if (
    allowAiImageFallback &&
    !isAd &&
    cleanSubImages.length === 0 &&
    integrationConfig?.imageGenEnabled &&
    officialImages.length === 0
  ) {
    const aiImg = await generateAiImageAsset({
      prompt: `Clean minimalist editorial lifestyle illustration for Xiaohongshu skincare note about ${String(
        draft?.title || 'daily routine'
      ).slice(0, 30)}, soft daylight, aesthetic pastel background, no products with brand logos`,
      postId,
      label: 'AI 生成氛围配图 · 请一眼核对无畸变',
      integrationConfig,
    });
    if (aiImg.ok) {
      visualItems.push({
        url: aiImg.url,
        source: 'ai_generated',
        isAiGenerated: true,
        aiModel: aiImg.model,
        aiNote: 'AI 生成图 · 请审核员一眼核对无畸变',
        templateId: 'none',
      });
    }
  }

  return { imageUrls: visualItems.map((v) => v.url), visualItems };
}
