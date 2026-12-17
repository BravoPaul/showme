const XHS_URL_REGEX =
  /https?:\/\/(?:xhslink\.com\/[A-Za-z0-9/_-]+|(?:www\.)?xiaohongshu\.com\/(?:explore|discovery\/item)\/[A-Za-z0-9]+[^\s，。！!,]*)/i;

function normalizeXhsUrl(rawUrl) {
  return String(rawUrl || '')
    .trim()
    .replace(/[，。！!、）)\]]+$/, '')
    .replace(/\/+$/, '');
}

function nowTimestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function parseAndValidateXhsReceipt(shareText, currentTaskId, allTasks) {
  const text = String(shareText || '').trim();
  if (!text) {
    return {
      ok: false,
      error: '请粘贴小红书 App 分享出来的笔记口令或链接',
    };
  }

  const match = XHS_URL_REGEX.exec(text);
  if (!match) {
    return {
      ok: false,
      error: '未识别到有效的小红书分享链接（支持小红书 App 点分享→复制链接的 xhslink.com 口令或网页链接）',
    };
  }

  const extractedUrl = normalizeXhsUrl(match[0]);
  const duplicate = (allTasks || []).find(
    (t) =>
      t &&
      t.id !== currentTaskId &&
      t.publishedNoteUrl &&
      normalizeXhsUrl(t.publishedNoteUrl).toLowerCase() === extractedUrl.toLowerCase()
  );

  if (duplicate) {
    return {
      ok: false,
      error: '该小红书笔记链接已被其他任务打卡使用过，请粘贴今天新发笔记的分享链接',
    };
  }

  return {
    ok: true,
    extractedUrl,
    publishedAt: nowTimestamp(),
  };
}
