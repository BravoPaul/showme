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
  '第一名',
  '国家级',
  '顶级',
  '根治',
  '包治',
  '特效',
  '100%有效',
  '永久',
  '医美级',
  '加V',
  '加微',
  '私信领',
];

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
