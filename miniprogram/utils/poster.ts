export interface CoverPosterOptions {
  photoLocalPath?: string;
  headline: string;
  subline: string;
  authorHandle: string;
  humanScore?: number;
  theme?: string;
}

function splitHeadlineLines(headline: string): string[] {
  const parts = String(headline || '无广开麦 / 说句大实话')
    .split(/[/\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length > 0) return parts.slice(0, 3);
  return ['真实体验分享'];
}

function drawRoundedRect(
  ctx: any,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function loadCanvasImage(canvas: WechatMiniprogram.Canvas, src: string): Promise<WechatMiniprogram.CanvasImage> {
  return new Promise((resolve, reject) => {
    const img = canvas.createImage();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

export async function renderCoverPoster(
  canvas: WechatMiniprogram.Canvas,
  options: CoverPosterOptions
): Promise<string> {
  const width = 600;
  const height = 800;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const lines = splitHeadlineLines(options.headline);
  const subline = (options.subline || '真实实测 · 活人口语').slice(0, 22);
  const handle = options.authorHandle || '@ShowMe创作者';
  const score = options.humanScore || 95;

  let loadedImg: WechatMiniprogram.CanvasImage | null = null;
  if (options.photoLocalPath) {
    try {
      loadedImg = await loadCanvasImage(canvas, options.photoLocalPath);
    } catch {
      loadedImg = null;
    }
  }

  if (loadedImg && loadedImg.width > 0 && loadedImg.height > 0) {
    // Center-crop cover draw
    const scale = Math.max(width / loadedImg.width, height / loadedImg.height);
    const drawW = loadedImg.width * scale;
    const drawH = loadedImg.height * scale;
    const dx = (width - drawW) / 2;
    const dy = (height - drawH) / 2;
    ctx.drawImage(loadedImg, dx, dy, drawW, drawH);

    // Bottom dark gradient scrim for readable bold headline
    const grad = ctx.createLinearGradient(0, height * 0.42, 0, height);
    grad.addColorStop(0, 'rgba(17, 19, 21, 0)');
    grad.addColorStop(0.55, 'rgba(17, 19, 21, 0.72)');
    grad.addColorStop(1, 'rgba(17, 19, 21, 0.94)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, height * 0.42, width, height * 0.58);

    // Top-left live tag
    ctx.fillStyle = 'rgba(17, 19, 21, 0.72)';
    drawRoundedRect(ctx, 36, 36, 176, 46, 12);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('● 实拍笔记', 58, 67);

    // Subline pill in Xiaohongshu Red
    ctx.fillStyle = '#E62E2D';
    drawRoundedRect(ctx, 36, 488, Math.min(width - 72, subline.length * 24 + 44), 48, 10);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText(subline, 56, 521);

    // Bold multi-line headline
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 52px sans-serif';
    lines.forEach((line, idx) => {
      ctx.fillText(line.slice(0, 11), 36, 600 + idx * 66);
    });

    // Footer author handle
    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.font = '22px sans-serif';
    ctx.fillText(`${handle}  ·  活人感 ${score} 分`, 36, 766);
  } else {
    // Editorial white/dark magazine typography cover aligned with DESIGN.md
    const isDark = options.theme === 'amber';
    ctx.fillStyle = isDark ? '#111315' : '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    // Subtle border frame
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(17,19,21,0.1)';
    ctx.lineWidth = 2;
    ctx.strokeRect(28, 28, width - 56, height - 56);

    // Top header bar
    ctx.fillStyle = '#E62E2D';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText('● SHOWME 真实大实话', 56, 92);

    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.55)' : '#616773';
    ctx.font = '22px sans-serif';
    ctx.fillText('1 / 4', width - 110, 92);

    // Horizontal divider
    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(17,19,21,0.12)';
    ctx.fillRect(56, 128, width - 112, 2);

    // Main bold typography headline
    lines.forEach((line, idx) => {
      ctx.fillStyle = idx === 0 ? '#E62E2D' : isDark ? '#FFFFFF' : '#111315';
      ctx.font = 'bold 56px sans-serif';
      ctx.fillText(line.slice(0, 10), 56, 265 + idx * 82);
    });

    // Subline pill
    ctx.fillStyle = isDark ? '#E62E2D' : '#111315';
    drawRoundedRect(ctx, 56, 540, Math.min(width - 112, subline.length * 26 + 52), 56, 12);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(subline, 80, 577);

    // Bottom divider & author
    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(17,19,21,0.12)';
    ctx.fillRect(56, 686, width - 112, 2);

    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.72)' : '#616773';
    ctx.font = '24px sans-serif';
    ctx.fillText(handle, 56, 738);
    ctx.fillText(`自然度 ${score}`, width - 175, 738);
  }

  return new Promise((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvas,
      destWidth: 900,
      destHeight: 1200,
      fileType: 'jpg',
      quality: 0.92,
      success: (res) => resolve(res.tempFilePath),
      fail: (err) => reject(new Error(err.errMsg || '封面合成导出失败')),
    });
  });
}
