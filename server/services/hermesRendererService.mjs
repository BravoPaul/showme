import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const HERMES_DIST_DIR = path.resolve(__dirname, '../renderer/hermes-dist');

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

const FONT_LADDER = [1.0, 0.96, 0.92, 0.88, 0.84, 0.8];
const GAP_LADDER = [1.0, 0.9, 0.82, 0.72, 0.65, 0.58];

// Serialize Chromium renders so production RAM stays predictable.
let renderChain = Promise.resolve();
function withRenderLock(fn) {
  const prev = renderChain;
  let release;
  renderChain = new Promise((r) => {
    release = r;
  });
  return prev.then(fn).finally(() => release());
}

function discoverChromiumCandidates() {
  const out = [];
  const envPath = String(process.env.CHROMIUM_EXECUTABLE_PATH || '').trim();
  if (envPath) out.push(envPath);

  const cacheRoots = [
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'),
    '/root/.cache/ms-playwright',
  ];
  for (const root of cacheRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      const dirs = fs
        .readdirSync(root, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name.startsWith('chromium'))
        .map((d) => d.name)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const dir of dirs) {
        out.push(path.join(root, dir, 'chrome-linux64', 'chrome'));
        out.push(path.join(root, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'));
        out.push(path.join(root, dir, 'chrome-linux', 'chrome'));
        for (const arch of ['chrome-mac-arm64', 'chrome-mac-x64', 'chrome-mac']) {
          out.push(
            path.join(
              root,
              dir,
              arch,
              'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
            )
          );
          out.push(
            path.join(
              root,
              dir,
              arch,
              'chrome-headless-shell'
            )
          );
        }
      }
    } catch {
      // ignore unreadable cache dir
    }
  }
  out.push(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome'
  );
  return out;
}

export function detectChromiumExecutable() {
  const candidates = discoverChromiumCandidates();
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  throw new Error(`未找到可用的 Chromium/Chrome 可执行文件（已检查 ${candidates.length} 个候选路径）`);
}

function safeJoin(rootDir, webPath) {
  const cleanRel = decodeURIComponent(String(webPath || '').split('?')[0]).replace(/^\/+/, '');
  if (!cleanRel || cleanRel.includes('\0')) return null;
  const resolved = path.resolve(rootDir, cleanRel);
  const rel = path.relative(path.resolve(rootDir), resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return resolved;
}

function startStaticRenderServer(distDir, renderAssetsDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = String(req.url || '/').split('?')[0];
      if (urlPath === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }

      const candidates = [];
      if (urlPath === '/' || urlPath === '/index.html') {
        candidates.push(path.join(distDir, 'index.html'));
      } else {
        if (renderAssetsDir) {
          const assetPath = safeJoin(renderAssetsDir, urlPath);
          if (assetPath) candidates.push(assetPath);
        }
        const distPath = safeJoin(distDir, urlPath);
        if (distPath) candidates.push(distPath);
      }

      const hit = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
      if (!hit) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Not found: ${urlPath}`);
        return;
      }
      const ext = path.extname(hit).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(hit).pipe(res);
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}/`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

async function finalizeSlideJpeg(pngBuffer, outputPath, targetWidth = 1080, seed = 1, isRealShot = false) {
  const quality = isRealShot ? 92 + (seed % 3) : 93 + (seed % 2);
  let pipeline = sharp(pngBuffer).resize({ width: targetWidth, kernel: 'lanczos3' });
  pipeline = isRealShot
    ? pipeline.sharpen({ sigma: 0.45, m1: 0.6, m2: 0.25 })
    : pipeline.sharpen({ sigma: 0.55, m1: 0.9, m2: 0.35 });

  const outBuf = await pipeline
    .jpeg({
      quality,
      mozjpeg: true,
      chromaSubsampling: isRealShot ? '4:2:0' : '4:4:4',
    })
    .toBuffer();

  fs.writeFileSync(outputPath, outBuf);
  const meta = await sharp(outBuf).metadata();
  return {
    width: meta.width || targetWidth,
    height: meta.height || 1440,
    bytes: outBuf.length,
  };
}

function escapeXml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function buildContactSheet(slidePaths, outputPath, cols = 3, slideLabels = []) {
  if (!slidePaths.length) return;
  const thumbW = 420;
  const thumbH = 560;
  const labelH = slideLabels.length > 0 ? 32 : 0;
  const cellH = thumbH + labelH;
  const gap = 16;
  const pad = 20;
  const rows = Math.ceil(slidePaths.length / cols);
  const sheetW = pad * 2 + cols * thumbW + (cols - 1) * gap;
  const sheetH = pad * 2 + rows * cellH + (rows - 1) * gap;

  const composites = [];
  for (let i = 0; i < slidePaths.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const left = pad + col * (thumbW + gap);
    const top = pad + row * (cellH + gap);

    if (labelH > 0) {
      const svg = Buffer.from(
        `<svg width="${thumbW}" height="${labelH}" xmlns="http://www.w3.org/2000/svg">` +
          `<rect width="${thumbW}" height="${labelH}" fill="#1E222A" />` +
          `<text x="${Math.round(thumbW / 2)}" y="${Math.round(labelH * 0.68)}" text-anchor="middle" ` +
          `font-family="Noto Sans CJK SC, PingFang SC, sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">${escapeXml(slideLabels[i] || `${i + 1}`)}</text>` +
          `</svg>`
      );
      composites.push({ input: svg, left, top });
    }

    const thumb = await sharp(slidePaths[i])
      .resize(thumbW, thumbH, { fit: 'cover', position: 'top' })
      .jpeg({ quality: 86, mozjpeg: true })
      .toBuffer();
    composites.push({ input: thumb, left, top: top + labelH });
  }

  await sharp({
    create: { width: sheetW, height: sheetH, channels: 3, background: { r: 241, g: 245, b: 249 } },
  })
    .composite(composites)
    .jpeg({ quality: 86, mozjpeg: true })
    .toFile(outputPath);
}

/**
 * Render a validated NoteIR using ShowMe's bundled static Hermes renderer (no Hermes repo needed at runtime).
 * Writes slides/01.jpg..0N.jpg and contact-sheet.jpg into outDir.
 */
export async function renderNoteWithHermesBundle({
  noteIr,
  manifest,
  renderAssetsDir,
  outDir,
  onSlideDone,
}) {
  if (!fs.existsSync(path.join(HERMES_DIST_DIR, 'index.html'))) {
    throw new Error(`ShowMe 内置渲染包缺失：${HERMES_DIST_DIR}`);
  }
  const slidesDir = path.join(outDir, 'slides');
  fs.mkdirSync(slidesDir, { recursive: true });

  return withRenderLock(async () => {
    const executablePath = detectChromiumExecutable();
    const srv = await startStaticRenderServer(HERMES_DIST_DIR, renderAssetsDir);
    let browser;
    const pageErrors = [];

    try {
      browser = await chromium.launch({
        executablePath,
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      });
      const context = await browser.newContext({
        viewport: { width: 1080, height: 1440 },
        deviceScaleFactor: 2,
        locale: 'zh-CN',
      });
      const page = await context.newPage();
      page.on('pageerror', (err) => pageErrors.push(`pageerror: ${err.message}`));
      page.on('console', (msg) => {
        if (msg.type() === 'error') pageErrors.push(`console.error: ${msg.text()}`);
      });

      await page.goto(srv.url, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__RENDER_READY__ && window.__SET_RENDER_STATE__), {
        timeout: 15000,
      });

      const renderedSlides = [];
      const slidePaths = [];
      const slideLabels = [];

      for (let i = 0; i < noteIr.slides.length; i++) {
        const slide = noteIr.slides[i];
        const targetHeight = Math.max(1080, Number(slide.maxHeightPx || slide.minHeightPx || 1440));
        const fileName = `${String(i + 1).padStart(2, '0')}.jpg`;
        const jpgPath = path.join(slidesDir, fileName);

        let chosen = { fontScale: 1.0, gapScale: 1.0, finalHeight: targetHeight, overflowPx: 0, brokenImageCount: 0, missingAssetCount: 0 };
        for (let step = 0; step < FONT_LADDER.length; step++) {
          const fontScale = FONT_LADDER[step];
          const gapScale = GAP_LADDER[step];
          await page.evaluate(
            async (payload) => {
              window.__SET_RENDER_STATE__(payload);
              await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
              const imgs = Array.from(document.querySelectorAll('img'));
              await Promise.all(
                imgs.map((img) =>
                  img.complete
                    ? Promise.resolve()
                    : new Promise((res) => {
                        img.addEventListener('load', () => res(), { once: true });
                        img.addEventListener('error', () => res(), { once: true });
                      })
                )
              );
              await Promise.all(
                imgs.map((img) =>
                  typeof img.decode === 'function' ? img.decode().catch(() => {}) : Promise.resolve()
                )
              );
              await document.fonts.ready;
            },
            { note: noteIr, slideIndex: i, manifest, fontScale, gapScale }
          );
          await page.waitForTimeout(45);

          const metrics = await page.evaluate(() => {
            const root = document.querySelector('[data-slide-root]');
            if (!root) return { hasRoot: false, scrollHeight: 0, clientHeight: 0, brokenImageCount: 0, missingAssetCount: 0 };
            const imgs = Array.from(root.querySelectorAll('img'));
            const brokenImageCount = imgs.filter((img) => !img.complete || img.naturalWidth === 0).length;
            const missingAssetCount = root.querySelectorAll('[data-missing-asset]').length;
            return {
              hasRoot: true,
              scrollHeight: Math.ceil(root.scrollHeight),
              clientHeight: Math.ceil(root.clientHeight),
              brokenImageCount,
              missingAssetCount,
            };
          });
          if (!metrics.hasRoot) {
            throw new Error(`第 ${i + 1} 页渲染失败：未找到 [data-slide-root]`);
          }
          const isFlex = slide.ratioMode === 'flex_vertical';
          const effectiveH = isFlex
            ? Math.min(Number(slide.maxHeightPx || 1920), Math.max(Number(slide.minHeightPx || 1440), metrics.scrollHeight))
            : targetHeight;
          const overflowPx = Math.max(0, metrics.scrollHeight - effectiveH);
          chosen = {
            fontScale,
            gapScale,
            finalHeight: effectiveH,
            overflowPx,
            brokenImageCount: metrics.brokenImageCount,
            missingAssetCount: metrics.missingAssetCount,
          };
          if (overflowPx <= 6) break;
        }

        if (chosen.brokenImageCount > 0 || chosen.missingAssetCount > 0) {
          throw new Error(
            `第 ${i + 1} 页图片素材加载失败（broken=${chosen.brokenImageCount}, missing=${chosen.missingAssetCount}），已中止并保留原版`
          );
        }

        await page.setViewportSize({ width: 1080, height: chosen.finalHeight });
        await page.waitForTimeout(50);
        const pngBuf = await page.locator('[data-slide-root]').first().screenshot({
          type: 'png',
          animations: 'disabled',
          omitBackground: false,
        });

        const info = await finalizeSlideJpeg(
          pngBuf,
          jpgPath,
          1080,
          Number(noteIr.theme?.antiFingerprintSeed || 1) + i,
          Boolean(slide.realShot)
        );
        slidePaths.push(jpgPath);
        slideLabels.push(`${String(i + 1).padStart(2, '0')} · ${slide.role}`);
        renderedSlides.push({
          index: i + 1,
          slideId: slide.id,
          role: slide.role,
          fileName,
          filePath: jpgPath,
          width: info.width,
          height: info.height,
          bytes: info.bytes,
          fontScale: chosen.fontScale,
          gapScale: chosen.gapScale,
          overflowPx: chosen.overflowPx,
        });
        if (typeof onSlideDone === 'function') {
          await onSlideDone(i + 1, noteIr.slides.length);
        }
      }

      const contactSheetPath = path.join(outDir, 'contact-sheet.jpg');
      await buildContactSheet(
        slidePaths,
        contactSheetPath,
        noteIr.slides.length >= 7 ? 4 : 3,
        slideLabels
      );

      return { slides: renderedSlides, contactSheetPath, pageErrors };
    } finally {
      if (browser) await browser.close().catch(() => {});
      await srv.close().catch(() => {});
    }
  });
}
