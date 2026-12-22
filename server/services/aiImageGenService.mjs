import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { UPLOADS_ROOT } from '../mediaUpload.mjs';

let customAiImageGenProvider = null;

export function setAiImageGenProvider(fn) {
  customAiImageGenProvider = typeof fn === 'function' ? fn : null;
}

export function resetAiImageGenProvider() {
  customAiImageGenProvider = null;
}

function normalizeImagesEndpoint(baseUrl) {
  const clean = String(baseUrl || 'https://api.pytn.blog/v1')
    .trim()
    .replace(/\/+$/, '');
  if (/\/images\/generations$/i.test(clean)) return clean;
  if (/\/v1$/i.test(clean)) return `${clean}/images/generations`;
  return `${clean}/v1/images/generations`;
}

async function persistBufferAsClean34Jpeg(buf, postId = 'note') {
  const dir = path.join(UPLOADS_ROOT, 'ai-images');
  await fs.promises.mkdir(dir, { recursive: true });
  const safePost = String(postId || 'note').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
  const filename = `ai-${safePost}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.jpg`;
  const filePath = path.join(dir, filename);

  // Strictly NO watermark or "AI generated" text drawn on the image pixels!
  await sharp(buf)
    .rotate()
    .resize(900, 1200, { fit: 'cover', position: 'centre' })
    .jpeg({ quality: 92 })
    .toFile(filePath);

  return {
    url: `/uploads/ai-images/${filename}`,
    filePath,
  };
}

export async function generateAiImageAsset({
  prompt,
  postId = 'note',
  label = 'AI 辅助配图',
  integrationConfig = {},
  size = '1024x1024',
  timeoutMs = 60_000,
} = {}) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) {
    return { ok: false, error: '生图提示词为空' };
  }

  const baseUrl = String(integrationConfig?.imageGenBaseUrl || 'https://api.pytn.blog/v1').trim();
  const model = String(integrationConfig?.imageGenModel || 'gpt-image-2.5-sunburst').trim();
  const apiKey = String(integrationConfig?.imageGenApiKey || '').trim();

  if (customAiImageGenProvider) {
    try {
      const mockRes = await customAiImageGenProvider({ prompt: cleanPrompt, model, size, baseUrl });
      const rawBuf = mockRes?.buffer
        ? mockRes.buffer
        : mockRes?.b64_json
          ? Buffer.from(mockRes.b64_json, 'base64')
          : null;
      if (!rawBuf) {
        return { ok: false, error: mockRes?.error || '生图 mock 未返回图片数据' };
      }
      const saved = await persistBufferAsClean34Jpeg(rawBuf, postId);
      return {
        ok: true,
        url: saved.url,
        filePath: saved.filePath,
        isAiGenerated: true,
        model: mockRes?.model || model,
        label,
      };
    } catch (err) {
      return { ok: false, error: err?.message || 'AI 生图失败' };
    }
  }

  if (!integrationConfig?.imageGenEnabled || !apiKey) {
    return { ok: false, error: 'AI 生图未启用或未配置密钥' };
  }

  const endpoint = normalizeImagesEndpoint(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        prompt: `${cleanPrompt}. Clean composition, no text, no watermark, natural aesthetic.`,
        size,
        n: 1,
      }),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, error: `AI 生图接口 HTTP ${res.status}: ${text.slice(0, 180)}` };
    }
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, error: 'AI 生图接口返回非 JSON 响应' };
    }
    const first = json?.data?.[0];
    let imgBuf = null;
    if (first?.b64_json) {
      imgBuf = Buffer.from(first.b64_json, 'base64');
    } else if (first?.url) {
      let safeUrl = null;
      try {
        const u = new URL(String(first.url));
        const host = u.hostname.toLowerCase();
        if (
          u.protocol === 'https:' &&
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
          safeUrl = u.toString();
        }
      } catch {
        safeUrl = null;
      }
      if (!safeUrl) {
        return { ok: false, error: 'AI 生图返回了不安全的图片地址' };
      }
      const imgRes = await fetch(safeUrl, { signal: controller.signal, redirect: 'error' });
      if (!imgRes.ok) {
        return { ok: false, error: `下载 AI 生成图失败 HTTP ${imgRes.status}` };
      }
      imgBuf = Buffer.from(await imgRes.arrayBuffer());
    }
    if (!imgBuf) {
      return { ok: false, error: 'AI 生图响应未包含图片 URL 或 base64' };
    }
    const saved = await persistBufferAsClean34Jpeg(imgBuf, postId);
    return {
      ok: true,
      url: saved.url,
      filePath: saved.filePath,
      isAiGenerated: true,
      model,
      label,
    };
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? 'AI 生图超时' : err?.message || 'AI 生图失败' };
  } finally {
    clearTimeout(timer);
  }
}

export async function testAiImageGenConnection(integrationConfig = {}) {
  const started = Date.now();
  const baseUrl = String(integrationConfig?.imageGenBaseUrl || 'https://api.pytn.blog/v1').trim();
  const model = String(integrationConfig?.imageGenModel || 'gpt-image-2.5-sunburst').trim();
  const apiKey = String(integrationConfig?.imageGenApiKey || '').trim();
  if (!apiKey && !customAiImageGenProvider) {
    return {
      ok: false,
      latencyMs: 0,
      model,
      baseUrl,
      error: '请先填写 AI 生图 API Key',
    };
  }
  const gen = await generateAiImageAsset({
    prompt: 'minimalist warm sunlight linen tabletop, soft natural shadow, editorial still life',
    postId: 'probe',
    label: '连通性测试图',
    integrationConfig: { ...integrationConfig, imageGenEnabled: true },
    timeoutMs: 45_000,
  });
  if (gen.ok && gen.filePath) {
    // Clean up probe image so repeated connection tests do not leak disk space
    fs.promises.unlink(gen.filePath).catch(() => {});
  }
  return {
    ok: Boolean(gen.ok),
    latencyMs: Date.now() - started,
    model,
    baseUrl,
    ...(gen.ok ? {} : { error: gen.error }),
  };
}
