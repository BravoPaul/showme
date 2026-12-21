export function getBeijingDateStr(daysOffset = 0): string {
  const now = new Date();
  const bj = new Date(now.getTime() + 8 * 3600 * 1000 + daysOffset * 86400 * 1000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取本地图片失败'));
    reader.readAsDataURL(file);
  });
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取录音数据失败'));
    reader.readAsDataURL(blob);
  });
}

export const XHS_RISK_WORDS = [
  '全网第一',
  '第一名',
  '第一',
  '最好用',
  '最有效',
  '最牛',
  '国家级',
  '顶级',
  '绝对',
  '根治',
  '包治',
  '包过',
  '特效',
  '100%有效',
  '100%',
  '零风险',
  '无副作用',
  '永久',
  '医美级',
  '加微信',
  '加V',
  '加微',
  '私信领',
  '私聊',
];

export function detectXhsForbiddenWords(text: string, extraWords: string[] = []): string[] {
  const haystack = String(text || '').toLowerCase();
  if (!haystack) return [];
  const merged = [...new Set([...XHS_RISK_WORDS, ...(extraWords || [])])]
    .map((w) => String(w || '').trim())
    .filter(Boolean);
  const hits = merged.filter((word) => haystack.includes(word.toLowerCase()));
  // Deduplicate substring hits covered by a longer matched phrase (e.g. keep "全网第一" over "第一", "加微信" over "加微")
  const sorted = [...hits].sort((a, b) => b.length - a.length);
  const kept: string[] = [];
  for (const w of sorted) {
    const lower = w.toLowerCase();
    if (!kept.some((prev) => prev.toLowerCase().includes(lower))) {
      kept.push(w);
    }
  }
  return kept;
}

export function cleanChineseSpeech(input: string): string {
  let s = String(input || '').trim();
  if (!s) return '';
  for (let i = 0; i < 3; i += 1) {
    s = s.replace(
      /([\u4e00-\u9fa5，。！？、；：（）「」])\s+([\u4e00-\u9fa5，。！？、；：（）「」])/g,
      '$1$2'
    );
  }
  return s.replace(/\s{2,}/g, ' ').trim();
}
