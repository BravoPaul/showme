import type { ForbiddenWordCategory, ForbiddenWordRule } from '../../types';

export interface ForbiddenWordHitDetail {
  word: string;
  replacement: string;
  category?: ForbiddenWordCategory | string;
  isCustom?: boolean;
}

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

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function maskProtectedText(rawText: string, exemptWords: string[] = []): string {
  let work = String(rawText || '');
  // Exempt #hashtags so XHS topic tags are never flagged or rewritten
  work = work.replace(/#[^\s#\[\]]+/g, () => ' ');
  const sortedExempt = [...new Set((exemptWords || []).map((w) => String(w || '').trim()).filter(Boolean))].sort(
    (a, b) => b.length - a.length
  );
  for (const phrase of sortedExempt) {
    const isAscii = /^[\x00-\x7F]+$/.test(phrase);
    const re = new RegExp(escapeRegExp(phrase), isAscii ? 'gi' : 'g');
    work = work.replace(re, () => ' ');
  }
  return work;
}

export function detectXhsForbiddenWordDetails(
  text: string,
  options: {
    rules?: ForbiddenWordRule[];
    extraWords?: string[];
    exemptWords?: string[];
  } = {}
): ForbiddenWordHitDetail[] {
  const masked = maskProtectedText(text, options.exemptWords || []);
  if (!masked.trim()) return [];

  const activeRules: ForbiddenWordHitDetail[] =
    Array.isArray(options.rules) && options.rules.length > 0
      ? options.rules
          .filter((r) => r && r.enabled && String(r.word || '').trim())
          .map((r) => ({
            word: String(r.word).trim(),
            replacement: String(r.replacement ?? ''),
            category: r.category,
            isCustom: r.isCustom,
          }))
      : XHS_RISK_WORDS.map((word) => ({
          word,
          replacement: '',
          category: 'extreme_ad_law',
        }));

  const seenWords = new Set(activeRules.map((r) => r.word.toLowerCase()));
  for (const raw of options.extraWords || []) {
    const word = String(raw || '').trim();
    if (!word || seenWords.has(word.toLowerCase())) continue;
    seenWords.add(word.toLowerCase());
    activeRules.push({
      word,
      replacement: '很温和',
      category: 'extreme_ad_law',
      isCustom: true,
    });
  }

  // Strictly longest-first with sentinel masking so e.g. 猛药 never triggers standalone 药
  const sorted = [...activeRules].sort((a, b) => b.word.length - a.word.length);
  let scan = masked;
  const hitMap = new Map<string, ForbiddenWordHitDetail>();
  for (const rule of sorted) {
    const isAscii = /^[\x00-\x7F]+$/.test(rule.word);
    const re = new RegExp(escapeRegExp(rule.word), isAscii ? 'gi' : 'g');
    if (re.test(scan)) {
      const key = rule.word.toLowerCase();
      if (!hitMap.has(key)) hitMap.set(key, rule);
      scan = scan.replace(re, () => ' ');
    }
  }
  return [...hitMap.values()];
}

export function detectXhsForbiddenWords(
  text: string,
  extraWords: string[] = [],
  options: { rules?: ForbiddenWordRule[]; exemptWords?: string[] } = {}
): string[] {
  return detectXhsForbiddenWordDetails(text, {
    rules: options.rules,
    extraWords,
    exemptWords: options.exemptWords,
  }).map((item) => item.word);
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
