import { z } from 'zod';
import { callChatCompletionWithMeta, extractJsonObject } from './llmService.mjs';
import { getOrBuildCreatorContextCache } from './creatorContextCacheService.mjs';
import {
  buildGeneCardPromptBlock,
  getPrototypeGeneCard,
  resolveGeneCardByMatch,
  resolveGeneCardForBenchmark,
  resolveGeneCardForCreator,
} from './geneCardRegistry.mjs';
import { routeProductionSpec } from './productionRouterService.mjs';
import { buildFactPack, checkDomainSafetyViolations } from './factPackService.mjs';
import { applyForbiddenWordReplacementsToPost } from './xhsForbiddenWordsService.mjs';
import { assembleVisualStream } from './visualCardRenderer.mjs';
import { buildResearchPromptContext } from './contentResearchAgent.mjs';
import { buildEvolutionPromptOverlay } from './aiEvolutionService.mjs';
import {
  planVisualStoryboard,
  renderVisualStoryboard,
} from './visualDirectorAgent.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';

export const V4_AI_CLICHE_BLACKLIST = [
  '综上所述',
  '总而言之',
  '不得不说',
  '值得一提的是',
  '教科书级别',
  '直接拉满',
  '稳得一批',
  'yyds',
  '绝绝子',
  '六边形战士',
  '给它磕一个',
  '内行人锐评',
  '脑补',
  '迭代代数',
  '不点名具体产品',
  '高风险参考，视',
  '【核心亮点】',
  '【核心配置】',
  '【适合谁】',
  '【毒话实评】',
  '【免责声明】',
  '【注意事项】',
  '【搭配】',
  '【总结】',
];

export const V4_PR_POLISH_BLACKLIST = [
  '兜底',
  '托住',
  '吃进皮里',
  '硬生生',
  '一丁点',
  '确实是干活的',
  '退得挺稳',
  '不交学费',
  '打动我的地方',
  '其实核心就看',
  '真正意义上的',
  '不过也把适用边界说清楚',
  '当然也要老实提一句',
];

export const HarnessCheckItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  status: z.enum(['pass', 'repaired', 'warn']),
  detail: z.string(),
});

export const HarnessReportSchema = z.object({
  overall: z.enum(['pass', 'repaired', 'warn']),
  autoRepairCount: z.number().int().min(0),
  repairedBy: z.enum(['none', 'deterministic', 'llm_surgical']),
  prototype: z.string(),
  anchorLevel: z.string(),
  geneCardName: z.string(),
  checks: z.array(HarnessCheckItemSchema),
  summary: z.string(),
});

function canUseLlmConfig(llmConfig) {
  return Boolean(
    llmConfig?.enabled &&
      (String(llmConfig?.geminiApiKey || '').trim() || String(llmConfig?.apiKey || '').trim())
  );
}

function clampTitle(str, maxChars = 20) {
  const chars = [...String(str || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim()];
  return chars.length <= maxChars ? chars.join('') : chars.slice(0, maxChars).join('').trim();
}

function checkSkuCountConsistency(title, body) {
  const t = String(title || '');
  const m = /(\d+)\s*(款|支|瓶|套|个|罐)/.exec(t);
  if (!m) return { ok: true, detail: '标题未声明固定 SKU 数量' };
  const expected = Number(m[1]);
  if (expected < 2 || expected > 12) return { ok: true, detail: '数量无需强制核对' };
  const bm = String(body || '').match(/这\s*(\d+)\s*(?:款|支|瓶|套|个|罐)/);
  if (bm && Number(bm[1]) !== expected) {
    return {
      ok: false,
      expected,
      found: Number(bm[1]),
      detail: `标题写「${expected}${m[2]}」，正文写「${bm[1]}${m[2]}」`,
    };
  }
  const numbered = String(body || '').match(/^\s*(?:\d+[.、:]|[1-9]️⃣)/gm) || [];
  if (numbered.length >= 2 && numbered.length !== expected) {
    return {
      ok: false,
      expected,
      found: numbered.length,
      detail: `标题写「${expected}${m[2]}」，正文列表项有 ${numbered.length} 项`,
    };
  }
  return { ok: true, detail: `计数一致（${expected}${m[2]}）` };
}

export function runStage6CircuitBreaker({
  draft,
  geneCard,
  factPack,
  productionSpec,
  db = null,
  org = null,
  adBrief = null,
}) {
  const checks = [];
  let violations = 0;

  // 1. Forbidden words auto-replacement check (v4.0 graded dict)
  const fwRes = applyForbiddenWordReplacementsToPost(draft, { db, org, adBrief });
  checks.push({
    id: 'forbidden_words',
    label: '违禁词分级替换',
    status: fwRes.replacedCount > 0 ? 'repaired' : 'pass',
    detail:
      fwRes.replacedCount > 0
        ? `已自动替换 ${fwRes.replacedCount} 处：${fwRes.replacements
            .slice(0, 3)
            .map((r) => `${r.word}→${r.replacement}`)
            .join('、')}`
        : '未命中违禁词',
  });

  // 2. AI cliché & PR polish blacklist + geneCard bannedPhrases
  const combinedText = `${draft.title || ''}\n${draft.body || ''}`;
  const bannedPool = [
    ...new Set([
      ...V4_AI_CLICHE_BLACKLIST,
      ...V4_PR_POLISH_BLACKLIST,
      ...(geneCard?.bannedPhrases || []),
    ]),
  ].filter(Boolean);
  const hitBans = bannedPool.filter((w) => w && combinedText.toLowerCase().includes(w.toLowerCase()));
  const wenCount = (String(draft.body || '').match(/稳稳/g) || []).length;
  if (wenCount >= 2 && !hitBans.includes('稳稳')) hitBans.push('稳稳×2+');
  if (hitBans.length > 0) violations += 1;
  checks.push({
    id: 'ai_cliche_blacklist',
    label: 'AI 腔与公关词熔断',
    status: hitBans.length > 0 ? 'warn' : 'pass',
    detail:
      hitBans.length > 0
        ? `命中：${hitBans.slice(0, 5).join('、')}`
        : '无 AI 套话、方括号模板或公关润色词',
  });

  // 3. Quantitative lossless lock (semantic number+unit fallback prevents duplicate append noise)
  const reqParams = Array.isArray(factPack?.quantitativeParams) ? factPack.quantitativeParams : [];
  const checkBody = `${draft.title || ''}\n${draft.body || ''}\n${draft.videoScript ? JSON.stringify(draft.videoScript) : ''}`;
  const checkBodyLower = checkBody.toLowerCase();
  const isZeroBody = productionSpec?.bodyMode === 'zero_body' && !draft.videoScript;
  const hasParamMatch = (p) => {
    const clean = String(p || '').trim();
    if (!clean) return true;
    if (checkBodyLower.includes(clean.toLowerCase())) return true;
    const core = clean.match(/\d+(?:\.\d+)?\s*(?:%|％|s|sec|秒|mins?|分钟|小时|h|天|周|个月|泵|滴|克|g|ml|mL|毫升|倍)/i);
    if (core) {
      const compactCore = core[0].replace(/\s+/g, '').toLowerCase();
      return checkBodyLower.replace(/\s+/g, '').includes(compactCore);
    }
    return false;
  };
  const missingParams = isZeroBody
    ? []
    : reqParams.filter((p) => p && !hasParamMatch(p));
  if (missingParams.length > 0) violations += 1;
  checks.push({
    id: 'quantitative_lock',
    label: '定量参数无损锁',
    status: missingParams.length > 0 ? 'warn' : 'pass',
    detail:
      reqParams.length === 0
        ? '无强制定量参数'
        : missingParams.length > 0
          ? `遗漏参数：${missingParams.slice(0, 4).join('、')}`
          : `已完整保留 ${reqParams.length} 项定量参数`,
  });

  // 4. SKU count consistency
  const countRes = checkSkuCountConsistency(draft.title, draft.body);
  if (!countRes.ok) violations += 1;
  checks.push({
    id: 'sku_count_consistency',
    label: '图文/标题计数一致',
    status: countRes.ok ? 'pass' : 'warn',
    detail: countRes.detail,
  });

  // 5. Body mode & hashtag count spec
  const expectedTags = geneCard?.hashtagCount || productionSpec?.hashtagCount || 8;
  const actualTags = Array.isArray(draft.tags) ? draft.tags.filter(Boolean).length : 0;
  const zeroBodyBroken =
    productionSpec?.bodyMode === 'zero_body' &&
    String(draft.body || '').replace(/#[^\s#]+/g, '').trim().length > 0;
  const tagsShort = actualTags < Math.min(4, expectedTags);
  if (zeroBodyBroken || tagsShort) violations += 1;
  checks.push({
    id: 'body_and_hashtag_spec',
    label: '正文模式与标签配额',
    status: zeroBodyBroken || tagsShort ? 'warn' : 'pass',
    detail: zeroBodyBroken
      ? '该基因卡要求 0 字正文，当前正文非空'
      : `当前 ${actualTags} 个标签（目标 ${expectedTags} 个）`,
  });

  // 6. Pluggable domain safety firewall (skincare only)
  const safetyHits = checkDomainSafetyViolations(checkBody, {
    domain: factPack?.domain || productionSpec?.domain || 'general',
  });
  if (safetyHits.length > 0) violations += 1;
  checks.push({
    id: 'domain_safety_firewall',
    label: factPack?.domain === 'skincare' ? '护肤科学安全防火墙' : '通用合规检查',
    status: safetyHits.length > 0 ? 'warn' : 'pass',
    detail:
      safetyHits.length > 0
        ? `拦截：${safetyHits.map((v) => v.label).join('、')}`
        : factPack?.domain === 'skincare'
          ? '未命中护肤禁忌或伪科学红线'
          : '通用垂类安全检查通过',
  });

  return {
    checks,
    violations,
    hitBans,
    missingParams,
    countRes,
    zeroBodyBroken,
    safetyHits,
    fwReplacedCount: fwRes.replacedCount,
  };
}

function applyDeterministicSurgicalRepair({ draft, checkResult, geneCard, factPack, productionSpec }) {
  let repaired = false;

  // 1. Strip banned clichés / PR polish words / brackets
  for (const w of [
    ...V4_AI_CLICHE_BLACKLIST,
    ...V4_PR_POLISH_BLACKLIST,
    ...(geneCard?.bannedPhrases || []),
  ]) {
    if (w && w !== '~') {
      const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const ciRe = new RegExp(esc, 'gi');
      if (ciRe.test(String(draft.body || ''))) {
        draft.body = String(draft.body || '').replace(ciRe, '');
        repaired = true;
      }
      if (ciRe.test(String(draft.title || ''))) {
        draft.title = clampTitle(String(draft.title || '').replace(ciRe, ''), 20);
        repaired = true;
      }
    }
  }
  if (geneCard?.bannedPhrases?.includes('~') && String(draft.body || '').includes('~')) {
    draft.body = draft.body.replace(/~/g, '');
    repaired = true;
  }
  if ((String(draft.body || '').match(/稳稳/g) || []).length >= 2) {
    let first = true;
    draft.body = draft.body.replace(/稳稳/g, (m) => {
      if (first) {
        first = false;
        return m;
      }
      return '';
    });
    repaired = true;
  }

  // 2. Replace skincare safety violations cleanly across title, body, and videoScript
  //    Skip semantic rules (skin_no_fragrance_top5 / skin_no_sls_in_leaveon) so long guidance
  //    text is never spliced mid-sentence into garbled copy; let LLM rewrite or yellow-light surface them.
  for (const v of checkResult.safetyHits || []) {
    if (!v.snippet) continue;
    if (v.ruleId === 'skin_no_fragrance_top5' || v.ruleId === 'skin_no_sls_in_leaveon') continue;
    const safeText = v.safeReplacement || '先温和打底，别盲目叠加刺激';
    const cleanReplaceAll = (str) =>
      String(str || '')
        .split(v.snippet)
        .join(safeText)
        .replace(/别用用/g, '别用')
        .replace(/高浓度高浓度/g, '高浓度')
        .replace(/（([^）]+)）([^\s，,。！!？?；;：:])/g, '（$1），$2');
    if (String(draft.body || '').includes(v.snippet)) {
      draft.body = cleanReplaceAll(draft.body);
      repaired = true;
    }
    if (String(draft.title || '').includes(v.snippet)) {
      draft.title = clampTitle(cleanReplaceAll(draft.title), 20);
      repaired = true;
    }
    if (draft.videoScript && typeof draft.videoScript === 'object') {
      if (String(draft.videoScript.hook3s || '').includes(v.snippet)) {
        draft.videoScript.hook3s = cleanReplaceAll(draft.videoScript.hook3s);
        repaired = true;
      }
      if (String(draft.videoScript.endingCta || '').includes(v.snippet)) {
        draft.videoScript.endingCta = cleanReplaceAll(draft.videoScript.endingCta);
        repaired = true;
      }
      if (Array.isArray(draft.videoScript.segments)) {
        draft.videoScript.segments = draft.videoScript.segments.map((seg) => {
          if (seg?.spokenText && seg.spokenText.includes(v.snippet)) {
            repaired = true;
            return { ...seg, spokenText: cleanReplaceAll(seg.spokenText) };
          }
          return seg;
        });
      }
    }
  }

  // 3. Zero-body lock (preserve inline hashtags so zero-body notes keep their tags)
  if (productionSpec?.bodyMode === 'zero_body' && !draft.videoScript && draft.body) {
    const inlineTags = String(draft.body || '').match(/#[^\s#]+/g) || [];
    if (inlineTags.length > 0) {
      draft.tags = [...new Set([...(Array.isArray(draft.tags) ? draft.tags : []), ...inlineTags])].slice(0, 10);
    }
    draft.body = '';
    repaired = true;
  }

  // 4. Never append debug logs ("补充关键参数：...") to user-visible Xiaohongshu body!
  //    Missing quantitative params are highlighted cleanly via Stage 6 check warn or LLM rewrite.

  // 5. Pad hashtags cleanly if short
  const targetCount = Math.min(4, geneCard?.hashtagCount || 4);
  if (!Array.isArray(draft.tags)) draft.tags = [];
  const defaultFill = ['#真实体验', '#日常记录', '#干货分享', '#避坑指南'];
  for (const ft of defaultFill) {
    if (draft.tags.length >= targetCount) break;
    if (!draft.tags.includes(ft)) {
      draft.tags.push(ft);
      repaired = true;
    }
  }

  return repaired;
}

export function buildCommentFlywheel({ draft, geneCard, topic }) {
  const shortTitle = sliceChars(String(draft?.title || topic?.title || '这篇').trim(), 0, 14);
  const llmPinned = String(draft?.pinnedComment || '').trim();
  const painPoint = String(topic?.borrowedEvidence?.commentPainPoint || '').trim();
  const topQuote = Array.isArray(topic?.sourceEvidence?.quotes)
    ? String(topic.sourceEvidence.quotes[0] || '').trim()
    : '';
  const pinnedComment =
    llmPinned && [...llmPinned].length >= 8
      ? /[。！？?!~～]$/.test(llmPinned)
        ? llmPinned
        : `${llmPinned}。`
      : topQuote && topQuote.length >= 4
        ? /成分|哪个|推荐|能不能/.test(topQuote)
          ? `你们手头拿不准的产品，评论区直接甩名称或成分表，我抽空帮你们看～`
          : `这篇顺带回应下「${sliceChars(topQuote, 0, 24)}」，同情况的姐妹也可以评论区报肤质聊聊！`
        : painPoint && painPoint.length >= 6
          ? `${sliceChars(painPoint.replace(/^评论区真实高频点[:：]/, ''), 0, 32)}——关于「${shortTitle}」还有啥拿不准的，评论区见！`
          : geneCard?.commentFlywheel?.pinnedStyle && geneCard.commentFlywheel.pinnedStyle.length >= 6
            ? geneCard.commentFlywheel.pinnedStyle.includes('粉丝') ||
              geneCard.commentFlywheel.pinnedStyle.includes('补充')
              ? geneCard.commentFlywheel.pinnedStyle
              : `${geneCard.commentFlywheel.pinnedStyle}｜关于「${shortTitle}」你们最纠结哪一点？`
            : `关于「${shortTitle}」大家还有想问的吗？直接报你的肤质和需求，我挨个回。`;

  return {
    pinnedComment,
    quickReplies: [
      {
        question: topQuote ? sliceChars(topQuote, 0, 22) : '适合我吗 / 会不会踩雷？',
        reply: '先看自己日常耐受和出油/干燥情况，拿不准的话建议先局部或小样试几天再决定。',
      },
      { question: '是不是广呀？', reply: '把优点和真实小槽点都摊开说了，按需参考不硬安利。' },
      { question: '具体顺序 / 用量怎么搭？', reply: '精简一点最稳，重点用法和避坑提醒都整理在正文和图卡里啦。' },
    ],
  };
}

export function buildIndustrialCandidatePlan({ creator, org = null, db = null, topic = null, post = null } = {}) {
  const selfCard = resolveGeneCardForCreator(creator);
  const benchmarks = Array.isArray(creator?.benchmarkAccounts) ? creator.benchmarkAccounts : [];
  const primaryBm = benchmarks[0] || null;
  const primaryBmCard = primaryBm
    ? resolveGeneCardForBenchmark(primaryBm)
    : getPrototypeGeneCard(selfCard.prototype === 'P-A' ? 'P-B' : 'P-A');

  const plan = [
    {
      id: 'self',
      kind: 'self_style',
      label: '像本人',
      targetName: String(creator?.name || '博主').trim(),
      targetXhsId: String(creator?.xhsAccountId || '').trim(),
      geneCardId: selfCard.id,
      enabled: true,
      lockedRequired: true,
      knowledgeHit: !selfCard.isPrototype,
      sourceLabel: selfCard.isPrototype ? '原型基因卡' : '标杆基因卡',
      styleSummary: sliceChars(selfCard.summary, 0, 120),
    },
    {
      id: primaryBm ? `bm_${String(primaryBm.id || '1').trim()}` : 'bm_proto',
      kind: 'benchmark_style',
      label: primaryBm
        ? `像对标：${String(primaryBm.nickname || primaryBm.rawInput || '主力对标').trim()}`
        : `像对标：${primaryBmCard.name}`,
      targetName: primaryBm
        ? String(primaryBm.nickname || primaryBm.rawInput || primaryBmCard.name).trim()
        : primaryBmCard.name,
      targetXhsId: String(primaryBm?.xhsUserId || primaryBmCard.xhsId || '').trim(),
      geneCardId: primaryBmCard.id,
      enabled: true,
      lockedRequired: false,
      knowledgeHit: !primaryBmCard.isPrototype,
      sourceLabel: primaryBmCard.isPrototype ? '原型基因卡' : '标杆基因卡',
      styleSummary: sliceChars(primaryBmCard.summary, 0, 120),
    },
    {
      id: 'ai_fusion',
      kind: 'ai_fusion',
      label: 'AI 综合融合',
      targetName: `${creator?.name || '本人'} × 融合优选`,
      targetXhsId: '',
      geneCardId: selfCard.id,
      enabled: true,
      lockedRequired: false,
      knowledgeHit: true,
      sourceLabel: '双层强耦合融合',
      styleSummary: '融合本人真实人设视角与高转化结构节奏，保留定量参数与自然口语',
    },
  ];

  const refSnap = topic?.referenceNoteSnapshot || post?.referenceNoteSnapshot || null;
  if (refSnap) {
    plan.push({
      id: `ref_${String(refSnap.noteId || 'link').slice(0, 12)}`,
      kind: 'reference_note_style',
      label: '指定链接同风格',
      targetName: String(refSnap.title || '参考单篇').trim(),
      targetXhsId: '',
      geneCardId: selfCard.id,
      enabled: true,
      lockedRequired: false,
      knowledgeHit: true,
      sourceLabel: '单篇爆款对标',
      styleSummary: sliceChars(refSnap.styleBreakdown?.titleFormula || '复刻原篇结构与钩子', 0, 120),
      referenceNoteSnapshot: refSnap,
    });
  }

  return plan.slice(0, 4);
}

function buildDeterministicDraft({
  planItem,
  geneCard,
  factPack,
  productionSpec,
  topic,
  task,
  post,
  creator,
  contentFormat,
  submissionText,
  targetKeywords,
  isAd,
  adBrief,
  now,
}) {
  const topicLead = sliceChars(String(topic?.title || task?.title || post?.title || '日常实测').trim(), 0, 14);
  const quantStr = factPack.quantitativeParams.slice(0, 5).join(' / ');
  const tipStr = factPack.counterIntuitiveTips.slice(0, 2).join('；');
  const snippet = submissionText
    ? sliceChars(submissionText.replace(/\s+/g, ' ').trim(), 0, 110)
    : `围绕「${topicLead}」整理了真实用下来的关键细节。`;

  const desiredTags = Math.max(4, Math.min(10, geneCard?.hashtagCount || 8));
  const tagPool = [
    ...targetKeywords.map((k) => `#${String(k).replace(/^#/, '').trim()}`),
    ...(isAd && adBrief?.brandName ? [`#${adBrief.brandName.replace(/^#/, '')}`] : []),
    ...(isAd && adBrief?.productName ? [`#${adBrief.productName.replace(/^#/, '')}`] : []),
    '#真实体验',
    '#日常记录',
    '#避坑指南',
    '#干货分享',
    '#实测分享',
    '#省流总结',
  ].filter((t) => t.length > 1);
  const tags = [...new Set(tagPool)].slice(0, desiredTags);

  const isZeroBody = productionSpec.bodyMode === 'zero_body' && contentFormat !== 'video_script';
  let body = '';
  if (!isZeroBody) {
    const lines = [
      planItem.kind === 'ai_fusion'
        ? `结合我自己的日常情况和好用的拆解逻辑，把「${topicLead}」直接说透`
        : planItem.kind === 'benchmark_style'
          ? `换个更直白的视角看「${topicLead}」，先上真实体感`
          : `记录一下这次「${topicLead}」的真实感受`,
      snippet,
      quantStr ? `关键参数：${quantStr}` : '',
      tipStr ? `顺手提醒一句：${tipStr}` : '',
      isAd && adBrief?.productName
        ? `这次手头在用的是 ${adBrief.productName}${adBrief.sellingPoints?.[0] ? `，${adBrief.sellingPoints[0]}` : ''}`
        : '',
      '你们平时遇到这种情况会怎么处理？评论区聊聊',
    ].filter(Boolean);
    body = geneCard?.microEntropy?.thumbLineBreaks ? lines.join('\n') : lines.join('\n\n');
  }

  const title = clampTitle(
    planItem.kind === 'reference_note_style' && planItem.referenceNoteSnapshot?.title
      ? `${sliceChars(planItem.referenceNoteSnapshot.title, 0, 12)}实测`
      : planItem.kind === 'benchmark_style'
        ? `${sliceChars(topicLead, 0, 10)}？一篇讲清`
        : planItem.kind === 'ai_fusion'
          ? `${sliceChars(topicLead, 0, 11)}避坑版`
          : topic?.suggestedTitleHook || topicLead,
    20
  );

  const coverHeadline = `${sliceChars(topicLead, 0, 9)} / ${
    factPack.quantitativeParams[0] || '真实体验'
  }`;

  const videoScript =
    contentFormat === 'video_script'
      ? {
          hook3s: `先说结论：${topicLead}别绕弯子。`,
          segments: [
            { durationSec: 12, spokenText: snippet, visualTip: '自然光原生帧直拍' },
            {
              durationSec: 12,
              spokenText: quantStr || '把最容易踩坑的地方直接避开',
              visualTip: '字幕轻强调关键参数',
            },
          ],
          endingCta: '你们平时怎么选？评论区说说。',
        }
      : null;

  return {
    id: makeId('cand'),
    styleId: planItem.id,
    kind: planItem.kind,
    styleLabel: planItem.label,
    targetName: planItem.targetName,
    knowledgeHit: Boolean(planItem.knowledgeHit),
    sourceLabel: planItem.sourceLabel || geneCard.name,
    geneCardId: geneCard.id,
    title,
    coverHeadline,
    body,
    tags,
    imageUrls: [],
    visualItems: [],
    ...(videoScript ? { videoScript } : {}),
    generatedBy: 'rule_fallback',
    llmProvider: 'rule_fallback',
    generatedAt: now,
  };
}

export async function runIndustrialCandidateHarness({
  post,
  topic = null,
  task = null,
  creator,
  org = null,
  db,
  llmConfig = null,
  useLlm = true,
  allowAiImageFallback = false,
  explicitPlan = null,
} = {}) {
  if (!post || !creator) return [];
  const now = getBeijingNow().label;
  const resolvedTopic =
    topic ||
    (post?.topicId ? (db.contentTopics || []).find((t) => t.id === post.topicId) : null) ||
    (task?.topicId ? (db.contentTopics || []).find((t) => t.id === task.topicId) : null) ||
    null;

  const contentFormat =
    (post?.contentFormat || 'image_post') === 'video_script' ? 'video_script' : 'image_post';
  const isAd = Boolean(post?.isAd || resolvedTopic?.isAd || task?.isAd);
  const adBrief = post?.adBriefSnapshot || resolvedTopic?.adBrief || null;
  const submissionText = String(
    task?.submission?.inputText || task?.submission?.asrTranscript || ''
  ).trim();
  const isRealSubmissionImg = (u) => typeof u === 'string' && u.trim() && !u.includes('/uploads/posters/');
  const submissionImages = Array.isArray(task?.submission?.imageUrls)
    ? task.submission.imageUrls.filter(isRealSubmissionImg)
    : Array.isArray(post?.imageUrls)
      ? post.imageUrls.filter(isRealSubmissionImg)
      : [];

  const targetKeywords = [
    ...new Set([
      ...(Array.isArray(adBrief?.mustIncludeKeywords) ? adBrief.mustIncludeKeywords : []),
      ...(Array.isArray(post?.contentPlan?.targetKeywords) ? post.contentPlan.targetKeywords : []),
      ...(Array.isArray(creator?.defaultKeywords) ? creator.defaultKeywords : []),
    ]),
  ]
    .map((k) => String(k || '').replace(/^#/, '').trim())
    .filter(Boolean)
    .slice(0, 8);

  const productionSpec =
    post?.productionSpec ||
    task?.productionSpec ||
    routeProductionSpec({ topic: resolvedTopic, creator, org, contentFormat });
  post.productionSpec = productionSpec;

  // Stage 3: FactPack computed ONCE per post (never repeated per candidate!)
  const factPack = buildFactPack({ topic: resolvedTopic, task, creator, org, db });
  post.factPack = factPack;

  // Plan: respect explicit styleCandidatesPlan if provided (keeps v3.5.0 contract exact!)
  const planList =
    Array.isArray(explicitPlan) && explicitPlan.length > 0
      ? explicitPlan.filter((p) => p && p.enabled !== false).slice(0, 4)
      : buildIndustrialCandidatePlan({ creator, org, db, topic: resolvedTopic, post });

  const effectiveLlm = useLlm && canUseLlmConfig(llmConfig);
  const aiContentMaterial = post?.aiContentMaterial || task?.aiContentMaterial || null;
  const researchContextText = buildResearchPromptContext(aiContentMaterial);
  const noteEvoOverlay = buildEvolutionPromptOverlay({
    stage: 'note_writer',
    orgId: org?.id || creator?.orgId || '',
    creatorId: creator?.id || '',
    db,
    topicTitle: resolvedTopic?.title || task?.title || post?.title || '',
  });
  const { entry: ctxEntry } = effectiveLlm
    ? await getOrBuildCreatorContextCache({ creator, org, db })
    : { entry: null };

  const candidates = await Promise.all(
    planList.map(async (planItem) => {
      const geneCard =
        (planItem.geneCardId
          ? resolveGeneCardByMatch({ id: planItem.geneCardId })
          : null) ||
        (planItem.kind === 'benchmark_style'
          ? resolveGeneCardForBenchmark({
              nickname: planItem.targetName,
              xhsUserId: planItem.targetXhsId,
            })
          : resolveGeneCardForCreator(creator));

      // Visual Director Phase A (Pre-write): decide skin, slide roles, and body-depth/tone cue BEFORE Writer drafts
      const visualStoryboard = await planVisualStoryboard({
        topic: resolvedTopic,
        task,
        post,
        creator,
        org,
        planItem,
        geneCard,
        factPack,
        aiContentMaterial,
        submissionImages,
        contentFormat,
        llmConfig,
        useLlm: effectiveLlm,
      });
      const isDeepGuide = visualStoryboard.bodyDepthMode === 'deep_guide';

      let draft = buildDeterministicDraft({
        planItem,
        geneCard,
        factPack,
        productionSpec,
        topic: resolvedTopic,
        task,
        post,
        creator,
        contentFormat,
        submissionText,
        targetKeywords,
        isAd,
        adBrief,
        now,
      });

      if (effectiveLlm) {
        try {
          const outlineList =
            Array.isArray(post?.contentPlan?.outlinePoints) && post.contentPlan.outlinePoints.length > 0
              ? post.contentPlan.outlinePoints
              : Array.isArray(resolvedTopic?.noteGoalCard?.outlinePoints)
                ? resolvedTopic.noteGoalCard.outlinePoints
                : [];
          const borrowed = resolvedTopic?.borrowedEvidence || post?.borrowedEvidence || null;
          const refSnap = planItem.referenceNoteSnapshot || resolvedTopic?.referenceNoteSnapshot || post?.referenceNoteSnapshot || null;
          const readerPainQuotes = [
            ...(Array.isArray(refSnap?.topCommentsTop3) ? refSnap.topCommentsTop3 : []),
            ...(Array.isArray(resolvedTopic?.sourceEvidence?.quotes) ? resolvedTopic.sourceEvidence.quotes : []),
          ]
            .map((s) => String(s || '').trim())
            .filter(Boolean);
          const uniquePainQuotes = [...new Set(readerPainQuotes)].slice(0, 4);

          const slotDirectiveMap = {
            self_style:
              '【本槽位风格差异化硬要求·本人风】克制平实、像给朋友算明白账的实测笔记。标题必须走「真实体验结论/肤质适配」角度，不要照抄目标卡原标题。',
            benchmark_style: `【本槽位风格差异化硬要求·对标风】彻底切换成「${planItem.targetName}」的人设语气与结构（强逻辑拆解/犀利短句吐槽/先抛反差暴论再拆细节），标题必须换用全新的「反差/劝退/争议对比」钩子，严禁和本人风或目标卡原标题雷同！禁止出现“内行人锐评”这种油腻装腔词或 #内行人锐评 废标签！`,
            ai_fusion:
              '【本槽位风格差异化硬要求·AI融合风】做成「高收藏可截图自查清单/对比框架」结构，标题突出数字或“自查/清单/避雷标准”，把博主真实体验和评论区最高频痛点融合收口。',
            reference_note_style:
              '【本槽位风格差异化硬要求·爆款同风格】学习参考原篇的情绪钩子和段落节奏转折，但完全换成当前博主的真实视角与增量干货；严禁照抄原篇独有词（如“省流版”）或连续超过8字。',
          };
          const slotDirective = slotDirectiveMap[planItem.kind] || slotDirectiveMap.self_style;

          const promptBody = [
            `【候选槽位】${planItem.label}`,
            slotDirective,
            `【账号基因卡硬约束】\n${buildGeneCardPromptBlock(geneCard)}`,
            `【AI 视觉导演《图文分工分镜》（请与画面天然呼应、信息互补不机械复读）】\n封面皮肤=${visualStoryboard.coverTemplateId}｜正文深度模式=${visualStoryboard.bodyDepthMode}｜目标正文字数=${visualStoryboard.targetBodyCharRange[0]}~${visualStoryboard.targetBodyCharRange[1]}字\n导演思路：${visualStoryboard.directorRationale}\n行文与分工提示：${visualStoryboard.writerStyleCue}${
              isDeepGuide
                ? '\n【深度科普解锁指令】本篇为深度科普/成分使用指南，优先遵守上述 650~1200 字深度篇幅目标（解除原基因卡短篇字数上限！），完整写透机制、浓度梯度、肤质分层、上手频率与翻车急救，同时保持博主活人口吻与手机短段呼吸感。'
                : ''
            }`,
            researchContextText
              ? `【AI 备选内容素材（整份注入，由你按本篇定位与博主一手实测自主判断全用、部分选用或完全不用）】\n以下为提前备好的客观素材池：若本篇偏科普/成分指南/多品对比，请充分吸收其中的核心原理、浓度梯度、步骤与避坑细节；若博主一手实测已足够饱满或本篇走精简实拍风格，可只挑最贴合的要点甚至完全不选用，严禁生硬堆砌。\n${researchContextText}`
              : '',
            `【无损事实包 FactPack】\n定量参数（自然融入正文即可，严禁文末列清单硬拼）：${factPack.quantitativeParams.join('、') || '无'}\n反直觉手法/禁忌：${factPack.counterIntuitiveTips.join('；') || '无'}`,
            `【后台合规禁区（严禁把下列规则抄写、背诵或拼进小红书正文，仅用于自己写稿时不踩雷）】\n${factPack.safetyBoundaries.join('；')}`,
            `【选题与内容方向（仅作事实骨架，禁止3篇候选逐字复读同一句话）】主题：${resolvedTopic?.title || task?.title || post?.title}｜切口：${post?.contentPlan?.angle || resolvedTopic?.noteGoalCard?.angle || resolvedTopic?.summary || ''}`,
            outlineList.length > 0 ? `【核心要覆盖的事实要点】\n${outlineList.map((pt, i) => `${i + 1}. ${pt}`).join('\n')}` : '',
            borrowed
              ? `【深度借题依据（严禁抄原句超过8字；如原篇是看图弱文或含约数估算，必须克制表达）】\n原篇核心观点：${borrowed.originCorePoint || '无'}\n借鉴高互动结构：${borrowed.borrowedStructure || '无'}\n评论区痛点：${borrowed.commentPainPoint || '无'}\n本账号差异化改编：${borrowed.adaptationDiff || '无'}${borrowed.aiUpgradeNote ? `\nAI综合升级点（成稿必须重点体现）：${borrowed.aiUpgradeNote}` : ''}`
              : '',
            uniquePainQuotes.length > 0
              ? `【读者/评论区真实高频痛点（正文须自然回应，置顶评论也须紧扣提问意图）】\n${uniquePainQuotes.map((q) => `- 「${q}」`).join('\n')}`
              : '',
            `【博主已核实一手实测素材（仅以下内容允许用“我测过/我用过/我实拍”第一人称陈述！必须至少自然保留其中 1–2 条真实细节或原话，严禁丢弃！）】\n${submissionText || '（本次无博主一手实测回传：全篇必须改用客观成分/配方/选购标准科普口径，严禁假装上脸实测！）'}`,
            `【实拍图数】${submissionImages.length} 张`,
            `【严禁编造假实测红线】\n- 博主没写“两版都用过/双版对比”，严禁编造“两版我各用了两周”“抹开像猪油膏”“丰润版推开油膜感”！\n- 博主没写“妆前间隔几分钟不搓泥”，严禁编造“我试过等五分钟/两三分钟不打架”！\n- 没实测到的版本或维度，一律写客观定位分析（如“从配方体系/质地定位看，丰润版偏高油脂更适合极干皮”）或建议读者先拿小样试错。\n- 若博主回传了“只用了一瓶/未指明具体哪版/无对比图”，封面大字严禁打“两版实测”。`,
            `【成分常识核对】
- 驻留/底妆类只写该品类真实相关成分（月桂醇属脂肪醇，不是油脂）。
- 香精通常在成分表靠后位置（<1%），排查香精应扫完整张表，哪怕排末尾也别大意。
- 没看完整全成分表前，不要武断锁定某 1-2 个温和/常规活性成分（如腺苷、槲皮素）为致敏元凶；常见排查方向应包含香精、防腐体系、部分植物提取物或个体不耐受。
- 脂皮与油痘肌存在重叠但不等同；过敏/易敏不稳定期卸妆优先选温水易冲洗的极简卸妆乳/凝胶，不建议卸妆水反复擦拭。
- 涉及多个版本时直接写出具体版本名（如丰润版 vs 紧塑版）。`,
            planItem.referenceNoteSnapshot
              ? `【指定参考爆款结构拆解】${JSON.stringify(planItem.referenceNoteSnapshot.styleBreakdown || {})}${
                  planItem.referenceNoteSnapshot.descSnippet
                    ? `\n【参考原篇节奏摘录（仅供学习节奏密度，严禁连续照搬超过8字）】${planItem.referenceNoteSnapshot.descSnippet}`
                    : ''
                }`
              : '',
            `【商单要求】${
              isAd && adBrief
                ? `品牌=${adBrief.brandName}｜产品=${adBrief.productName}｜卖点=${(adBrief.sellingPoints || []).join('、')}｜必带词=${(adBrief.mustIncludeKeywords || []).join('、')}｜禁词=${(adBrief.forbiddenWords || []).join('、')}`
                : '非商单'
            }`,
            `【目标关键词】${targetKeywords.join('、') || '无'}`,
            noteEvoOverlay.promptBlock || '',
          ]
            .filter(Boolean)
            .join('\n');

          const sysPrompt =
            contentFormat === 'video_script'
              ? '你是小红书工业化口播编导。严格遵守「账号基因卡硬约束」「博主已核实一手实测素材」「严禁编造假实测红线」「成分常识核对」。禁止方括号模板、AI烂梗（姐妹们听我说/内行人锐评/稳得一批/直接拉满/绝绝子/总体来说表现不错/适合有需求的人）与公关修辞（兜底/托住/稳稳）。绝不把内部审稿词（如“脑补”“迭代代数”“高风险参考，视”）写进台词，绝不把洁面强表活误写入粉底或面霜。只返回合法 JSON：{"title":"<=20字语义完整中文短句","coverHeadline":"封面大字","body":"配文(0字基因卡留空)","tags":["#标签"],"pinnedComment":"贴合本槽位人设与评论痛点的置顶评论(带标点)","videoScript":{"hook3s":"","segments":[{"durationSec":12,"spokenText":"","visualTip":""}],"endingCta":""}}'
              : '你是小红书工业化笔记主笔。严格遵守「账号基因卡硬约束」（含0字正文锁、拇指碎行律、标点毛边、标签数）、「本槽位风格差异化硬要求」「博主已核实一手实测素材」「严禁编造假实测红线」「成分常识核对」。\n排版与质感硬要求：\n1) 移动端呼吸感：每 1~2 句短句空一行（使用 \n\n 分段），清单项逐条独立换行，绝不连续堆 8 行或挤成一坨砖头；\n2) 标题 <= 20 字且语义完整，禁用生造怪词（如“炸脸”）、油腻口号（“内行人锐评”）和机械叠词（“敏敏肌敏敏”“红红敏敏”）；同一篇内对敏感人群统一自然称呼；\n3) 绝不把后台约束词（如“脑补”“表活类”“迭代代数”“不点名具体产品”“高风险参考，视”）或合规禁区条文写进读者正文或置顶评论；粉底/面霜中绝不提 SLS/ALS；\n4) 风格真正拉开差距：像本人=平实实测账本，像对标=冷面锋利配方拆解与态度鲜明短句，AI融合=高收藏可截图清单，同风格=情绪钩子+转折节奏，不要 4 篇共用同一套句序；\n5) 置顶评论 pinnedComment 紧扣评论区真实意图、自然合规、带完整标点（严禁出现“卸妆水反复擦拭”）。\n只返回合法 JSON：{"title":"<=20字","coverHeadline":"封面大字(用/分行，紧扣核心主题并含品类或品牌搜索词)","body":"小红书正文","tags":["#标签"],"pinnedComment":"专属置顶评论(1句完整话)"}';

          const meta = await callChatCompletionWithMeta(llmConfig, {
            systemPrompt: sysPrompt,
            stableContextBlock: ctxEntry?.stableContextBlock || '',
            userPrompt: promptBody,
            temperature: planItem.kind === 'benchmark_style' ? 0.68 : planItem.kind === 'reference_note_style' ? 0.62 : 0.52,
            timeoutMs: isDeepGuide ? 110_000 : 85_000,
            primaryTimeoutMs: isDeepGuide ? 70_000 : 50_000,
            fallbackTimeoutMs: 35_000,
            fastFallbackTimeoutMs: 25_000,
            reasoningEffort: 'low',
            responseFormatJson: true,
          });
          const parsed = meta?.content ? extractJsonObject(meta.content) : null;
          if (parsed && (String(parsed.body || '').trim() || productionSpec.bodyMode === 'zero_body')) {
            const cleanParsedTags =
              Array.isArray(parsed.tags) && parsed.tags.length > 0
                ? parsed.tags
                    .map((t) => {
                      const s = String(t || '').trim();
                      return s ? (s.startsWith('#') ? s : `#${s}`) : '';
                    })
                    .filter((t) => t && t !== '#内行人锐评' && [...t].length <= 16)
                    .slice(0, 10)
                : [];
            draft = {
              ...draft,
              title: clampTitle(String(parsed.title || draft.title), 20),
              coverHeadline: String(parsed.coverHeadline || draft.coverHeadline).trim(),
              body: String(parsed.body ?? draft.body).trim(),
              pinnedComment: String(parsed.pinnedComment || '').trim(),
              tags: cleanParsedTags.length > 0 ? cleanParsedTags : draft.tags,
              ...(contentFormat === 'video_script' && parsed.videoScript
                ? { videoScript: parsed.videoScript }
                : {}),
              generatedBy: 'llm',
              llmProvider: meta.provider || 'deepseek',
            };
          }
        } catch {
          // keep deterministic draft
        }
      }

      // Stage 6: Deterministic Circuit Breaker + max 1 silent auto-repair
      let check1 = runStage6CircuitBreaker({
        draft,
        geneCard,
        factPack,
        productionSpec,
        db,
        org,
        adBrief,
      });

      let repairedBy = 'none';
      const initialFwCheck = check1.checks.find((c) => c.id === 'forbidden_words') || null;
      const initialFwReplaced = check1.fwReplacedCount > 0 ? check1.fwReplacedCount : 0;
      let autoRepairCount = initialFwReplaced;
      let repairNotes = initialFwReplaced > 0 ? [`违禁词替换${initialFwReplaced}处`] : [];

      if (check1.violations > 0) {
        if (effectiveLlm) {
          try {
            const failReasons = check1.checks
              .filter((c) => c.status === 'warn')
              .map((c) => `${c.label}：${c.detail}`)
              .join('；');
            const fixMeta = await callChatCompletionWithMeta(llmConfig, {
              systemPrompt:
                '你是小红书成稿质检返工主笔。仅针对列出的不合格项做最小局部修改，保留原稿口语感与真实素材，严禁编造博主没做过的实测，严禁把合规条文或“补充关键参数”硬塞到文末，返回合法 JSON：{"title":"<=20字","body":"...","tags":["#..."]}',
              userPrompt: `不合格项：${failReasons}\n当前标题：${draft.title}\n当前正文：${draft.body}\n当前标签：${(draft.tags || []).join(' ')}\n必保定量参数：${factPack.quantitativeParams.join('、')}`,
              temperature: 0.2,
              timeoutMs: 24_000,
              reasoningEffort: 'low',
              responseFormatJson: true,
            });
            const fixParsed = fixMeta?.content ? extractJsonObject(fixMeta.content) : null;
            if (fixParsed) {
              if (fixParsed.title) draft.title = clampTitle(fixParsed.title, 20);
              if (typeof fixParsed.body === 'string') draft.body = fixParsed.body.trim();
              if (Array.isArray(fixParsed.tags) && fixParsed.tags.length > 0) {
                draft.tags = fixParsed.tags
                  .map((t) => String(t || '').replace(/^#+/, '').trim())
                  .filter((t) => t && t !== '内行人锐评')
                  .slice(0, 10)
                  .map((t) => `#${t}`);
              }
              repairedBy = 'llm_surgical';
              autoRepairCount += check1.violations;
              repairNotes.push(`定向重写${check1.violations}处`);
            }
          } catch {
            // fall through to deterministic repair
          }
        }
        const detCheck = runStage6CircuitBreaker({
          draft,
          geneCard,
          factPack,
          productionSpec,
          db,
          org,
          adBrief,
        });
        if (detCheck.violations > 0) {
          const didDetRepair = applyDeterministicSurgicalRepair({
            draft,
            checkResult: detCheck,
            geneCard,
            factPack,
            productionSpec,
          });
          if (didDetRepair) {
            if (repairedBy === 'none') repairedBy = 'deterministic';
            autoRepairCount += detCheck.violations;
            repairNotes.push(`规则修复${detCheck.violations}处`);
          }
        }
        check1 = runStage6CircuitBreaker({
          draft,
          geneCard,
          factPack,
          productionSpec,
          db,
          org,
          adBrief,
        });
        if (check1.fwReplacedCount > 0) {
          autoRepairCount += check1.fwReplacedCount;
          repairNotes.push(`复检违禁词${check1.fwReplacedCount}处`);
        }
      }

      if (initialFwReplaced > 0) {
        const fwIdx = check1.checks.findIndex((c) => c.id === 'forbidden_words');
        if (fwIdx >= 0 && check1.checks[fwIdx].status === 'pass' && initialFwCheck) {
          check1.checks[fwIdx] = initialFwCheck;
        }
      }

      const hasWarn = check1.checks.some((c) => c.status === 'warn');
      const overall = hasWarn ? 'warn' : autoRepairCount > 0 ? 'repaired' : 'pass';
      draft.harnessReport = HarnessReportSchema.parse({
        overall,
        autoRepairCount,
        repairedBy,
        prototype: productionSpec.prototype,
        anchorLevel: productionSpec.anchorLevel,
        geneCardName: geneCard.name,
        checks: check1.checks,
        summary: hasWarn
          ? `黄灯提醒（${check1.checks.filter((c) => c.status === 'warn').map((c) => c.label).join('、')}）`
          : autoRepairCount > 0
            ? `已自动修 ${autoRepairCount} 处并过检${repairNotes.length ? `（${repairNotes.join('、')}）` : ''}`
            : '已过 6 阶质检',
      });

      const flywheel = buildCommentFlywheel({ draft, geneCard, topic: resolvedTopic });
      const pinnedObj = { title: '', body: flywheel.pinnedComment, tags: [] };
      const fwPinned = applyForbiddenWordReplacementsToPost(pinnedObj, { db, org, adBrief });
      if (fwPinned?.replacedCount > 0 && String(pinnedObj.body || '').trim()) {
        flywheel.pinnedComment = String(pinnedObj.body).trim();
      }
      draft.commentFlywheel = flywheel;

      // Visual Director Phase B (Post-write): render storyboard slides (including apple_notes_rich & raw photos)
      const visRes = await renderVisualStoryboard({
        storyboard: visualStoryboard,
        draft,
        factPack,
        submissionImages,
        postId: post.id,
        creatorHandle: creator?.xhsHandle || `@${creator?.name || '博主'}`,
        db,
        org,
        adBrief,
        integrationConfig: db?.integrationConfig || {},
        allowAiImageFallback,
      });
      draft.imageUrls = visRes.imageUrls;
      draft.visualItems = visRes.visualItems;
      draft.visualStoryboard = visRes.visualStoryboard;
      return draft;
    })
  );

  post.styleCandidates = candidates;
  const keepSelected = candidates.find(
    (c) => c.id === post.selectedCandidateId || c.styleId === post.selectedCandidateId
  );
  const winning = keepSelected || candidates[0];
  if (winning) {
    post.selectedCandidateId = winning.id;
    post.title = clampTitle(winning.title, 20);
    post.coverHeadline = winning.coverHeadline;
    post.body = winning.body;
    post.tags = winning.tags;
    if (Array.isArray(winning.imageUrls) && winning.imageUrls.length > 0) {
      post.imageUrls = [...winning.imageUrls];
      post.coverUrl = winning.imageUrls[0];
      if (Array.isArray(winning.visualItems)) {
        post.visualItems = [...winning.visualItems];
      }
    } else if (Array.isArray(winning.visualItems) && winning.visualItems.length > 0) {
      post.visualItems = [...winning.visualItems];
    }
    if (winning.visualStoryboard) post.visualStoryboard = winning.visualStoryboard;
    if (winning.harnessReport) post.harnessReport = winning.harnessReport;
    if (winning.commentFlywheel) post.commentFlywheel = winning.commentFlywheel;
    if (winning.videoScript) post.videoScript = winning.videoScript;
    if (Array.isArray(winning.complianceReplacements) && winning.complianceReplacements.length > 0) {
      post.complianceReplacements = [...winning.complianceReplacements];
    }
  }
  post.candidateGenerationStatus = 'ready';
  post.candidateGenerationError = '';
  post.updatedAt = now;
  return candidates;
}
