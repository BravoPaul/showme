import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sliceChars } from '../utils/ids.mjs';
import { resolveGeneCardByMatch } from './geneCardRegistry.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ACCOUNTS_DIR = path.resolve(__dirname, '../../knowledge/accounts');

let cachedEntries = null;

function normalizeMatchKey(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/[（）()_\-\s·•/／｜|]+/g, '')
    .trim();
}

function parseAccountFolderName(dirName) {
  const m = /^\d+-([^-]+)-(.+)$/.exec(String(dirName || '').trim());
  if (!m) return { xhsId: '', accountName: String(dirName || '').trim() };
  return {
    xhsId: String(m[1] || '').trim(),
    accountName: String(m[2] || '').replace(/_/g, ' ').trim(),
  };
}

function extractCompactManualDigest(markdownText) {
  const text = String(markdownText || '').replace(/\r\n/g, '\n');
  if (!text.trim()) return '';

  const chunks = [];
  const grabSection = (headingRegex, maxChars = 220) => {
    const match = headingRegex.exec(text);
    if (!match) return;
    const startIdx = match.index;
    const rest = text.slice(startIdx);
    const lines = rest
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^\|[\s:|-]+\|$/.test(l))
      .slice(0, 8)
      .map((l) =>
        l
          .replace(/<br\s*\/?>/gi, '；')
          .replace(/\|/g, '｜')
          .replace(/\*\*([^*]+)\*\*/g, '$1')
          .replace(/`([^`]+)`/g, '$1')
          .replace(/\s{2,}/g, ' ')
          .trim()
      );
    const merged = lines.join('\n').trim();
    if (merged) chunks.push(sliceChars(merged, 0, maxChars));
  };

  // Title formula hard rules
  grabSection(/###\s*全局硬指标[\s\S]*/, 220);
  // Banned greasy marketing words
  grabSection(/###\s*绝对禁用的油腻营销词[\s\S]*/, 160);
  // Key structure table row preview
  grabSection(/##\s*⚡\s*正文车身[\s\S]*/, 240);

  if (chunks.length === 0) {
    return sliceChars(text.replace(/[#*`>]+/g, ' ').replace(/\s+/g, ' ').trim(), 0, 560);
  }
  return sliceChars(chunks.join('\n'), 0, 650);
}

export function clearStyleKnowledgeCache() {
  cachedEntries = null;
}

export function loadStyleKnowledgeIndex(accountsDir = DEFAULT_ACCOUNTS_DIR) {
  if (accountsDir === DEFAULT_ACCOUNTS_DIR && cachedEntries) {
    return cachedEntries;
  }
  const entries = [];
  try {
    if (!fs.existsSync(accountsDir)) {
      if (accountsDir === DEFAULT_ACCOUNTS_DIR) cachedEntries = entries;
      return entries;
    }
    const dirents = fs.readdirSync(accountsDir, { withFileTypes: true });
    for (const d of dirents) {
      if (!d.isDirectory()) continue;
      const dirPath = path.join(accountsDir, d.name);
      const files = fs.readdirSync(dirPath).filter((f) => f.endsWith('.md'));
      const styleFile =
        files.find((f) => f.startsWith('03-')) ||
        files.find((f) => f.includes('风格克隆')) ||
        null;
      if (!styleFile) continue;
      const manualPath = path.join(dirPath, styleFile);
      const { xhsId, accountName } = parseAccountFolderName(d.name);
      const rawContent = fs.readFileSync(manualPath, 'utf8');
      const digest = extractCompactManualDigest(rawContent);
      entries.push({
        dirName: d.name,
        xhsId,
        xhsIdKey: normalizeMatchKey(xhsId),
        accountName,
        nameKey: normalizeMatchKey(accountName),
        manualPath,
        digest,
      });
    }
  } catch {
    // non-fatal: graceful fallback to profile summary
  }
  if (accountsDir === DEFAULT_ACCOUNTS_DIR) {
    cachedEntries = entries;
  }
  return entries;
}

export function resolveStyleKnowledgeProfile({
  name = '',
  xhsId = '',
  fallbackStyleNote = '',
  creatorContextText = '',
  sampleTitles = [],
  accountsDir = DEFAULT_ACCOUNTS_DIR,
} = {}) {
  const index = loadStyleKnowledgeIndex(accountsDir);
  const idKey = normalizeMatchKey(xhsId);
  const nameKey = normalizeMatchKey(name);

  let hit = null;
  if (idKey) {
    hit = index.find((e) => e.xhsIdKey && e.xhsIdKey === idKey) || null;
  }
  if (!hit && nameKey) {
    hit =
      index.find((e) => e.nameKey && e.nameKey === nameKey) ||
      index.find(
        (e) =>
          e.nameKey &&
          (e.nameKey.includes(nameKey) || (nameKey.length >= 2 && nameKey.includes(e.nameKey)))
      ) ||
      null;
  }

  if (hit && hit.digest) {
    const geneCard = resolveGeneCardByMatch({ name: hit.accountName || name, xhsId: hit.xhsId || xhsId });
    return {
      hitKnowledgeBase: true,
      sourceLabel: '已命中风格知识库',
      matchedAccountName: hit.accountName,
      stylePromptDigest: hit.digest,
      geneCard,
    };
  }

  const fallbackParts = [
    fallbackStyleNote ? `风格备注：${sliceChars(String(fallbackStyleNote).trim(), 0, 120)}` : '',
    creatorContextText ? `账号摘要：${sliceChars(String(creatorContextText).trim(), 0, 200)}` : '',
    Array.isArray(sampleTitles) && sampleTitles.length > 0
      ? `近期参考标题：${sampleTitles.slice(0, 4).map((t) => `《${sliceChars(t, 0, 18)}》`).join('、')}`
      : '',
  ].filter(Boolean);

  return {
    hitKnowledgeBase: false,
    sourceLabel: '使用博主档案摘要',
    stylePromptDigest:
      fallbackParts.join('；') || '真实自然口语分享风格，避免夸张广告词与模板腔，突出第一手体验细节。',
    geneCard: resolveGeneCardByMatch({ name, xhsId }),
  };
}

/**
 * Strictly build 1..4 planned style candidates for a creator:
 * - 0 configured benchmarks => ONLY [self_style] (NEVER invents stranger fallback benchmark!)
 * - 1..3 configured benchmarks => [self_style, ...configured benchmarks] (<= 4 total)
 */
export function buildStyleCandidatesPlanForCreator({ creator, org = null, db = null } = {}) {
  const ctxSummary = db?.creatorContextCaches?.[creator?.id]?.compactContextText || '';
  const selfProfile = resolveStyleKnowledgeProfile({
    name: creator?.name || '',
    xhsId: creator?.xhsAccountId || creator?.xhsDiagnosis?.xhsUserId || '',
    fallbackStyleNote: creator?.personaNotes || creator?.accountPlan?.positioningTitle || '',
    creatorContextText: ctxSummary,
    sampleTitles: (db?.creatorContextCaches?.[creator?.id]?.pastNotesUsed || []).map((n) => n.title),
  });

  const plan = [
    {
      id: 'self',
      kind: 'self_style',
      label: '本人过往风格',
      targetName: String(creator?.name || '博主').trim(),
      targetXhsId: String(creator?.xhsAccountId || '').trim(),
      enabled: true,
      lockedRequired: true,
      knowledgeHit: selfProfile.hitKnowledgeBase,
      sourceLabel: selfProfile.sourceLabel,
      styleSummary: sliceChars(selfProfile.stylePromptDigest, 0, 160),
    },
  ];

  const configuredBenchmarks = Array.isArray(creator?.benchmarkAccounts)
    ? creator.benchmarkAccounts.slice(0, 3)
    : [];

  configuredBenchmarks.forEach((bm, idx) => {
    const nick = String(bm?.nickname || bm?.rawInput || `对标博主${idx + 1}`).trim();
    const bmId = String(bm?.xhsUserId || bm?.rawInput || '').trim();
    const bmTitles = Array.isArray(db?.externalViralPool)
      ? db.externalViralPool
          .filter(
            (v) =>
              v?.creatorId === creator?.id &&
              v?.sourceKind === 'benchmark_account' &&
              (String(v?.authorNickname || '').includes(nick) ||
                (bmId && String(v?.sourceQuery || '').includes(bmId)))
          )
          .slice(0, 4)
          .map((v) => v.title)
          .filter(Boolean)
      : [];

    const bmProfile = resolveStyleKnowledgeProfile({
      name: nick,
      xhsId: bmId,
      fallbackStyleNote: bm?.styleNote || `参考对标博主「${nick}」的切入角度与口语表达节奏`,
      sampleTitles: bmTitles,
    });

    plan.push({
      id: `bm_${String(bm?.id || idx + 1).trim()}`,
      kind: 'benchmark_style',
      label: `对标：${nick}`,
      targetName: nick,
      targetXhsId: bmId,
      enabled: true,
      lockedRequired: false,
      knowledgeHit: bmProfile.hitKnowledgeBase,
      sourceLabel: bmProfile.sourceLabel,
      styleSummary: sliceChars(bmProfile.stylePromptDigest, 0, 160),
    });
  });

  return plan.slice(0, 4);
}
