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

  // 3. Quantitative lossless lock
  const reqParams = Array.isArray(factPack?.quantitativeParams) ? factPack.quantitativeParams : [];
  const checkBody = `${draft.title || ''}\n${draft.body || ''}\n${draft.videoScript ? JSON.stringify(draft.videoScript) : ''}`;
  const isZeroBody = productionSpec?.bodyMode === 'zero_body' && !draft.videoScript;
  const missingParams = isZeroBody
    ? []
    : reqParams.filter((p) => p && !checkBody.toLowerCase().includes(String(p).toLowerCase()));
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

  // 2. Replace skincare safety violations across title, body, and videoScript
  for (const v of checkResult.safetyHits || []) {
    if (!v.snippet) continue;
    const safeText = v.safeReplacement || '先温和打底，别盲目叠加刺激';
    if (String(draft.body || '').includes(v.snippet)) {
      draft.body = draft.body.split(v.snippet).join(safeText);
      repaired = true;
    }
    if (String(draft.title || '').includes(v.snippet)) {
      draft.title = clampTitle(draft.title.split(v.snippet).join(safeText), 20);
      repaired = true;
    }
    if (draft.videoScript && typeof draft.videoScript === 'object') {
      if (String(draft.videoScript.hook3s || '').includes(v.snippet)) {
        draft.videoScript.hook3s = draft.videoScript.hook3s.split(v.snippet).join(safeText);
        repaired = true;
      }
      if (String(draft.videoScript.endingCta || '').includes(v.snippet)) {
        draft.videoScript.endingCta = draft.videoScript.endingCta.split(v.snippet).join(safeText);
        repaired = true;
      }
      if (Array.isArray(draft.videoScript.segments)) {
        draft.videoScript.segments = draft.videoScript.segments.map((seg) => {
          if (seg?.spokenText && seg.spokenText.includes(v.snippet)) {
            repaired = true;
            return { ...seg, spokenText: seg.spokenText.split(v.snippet).join(safeText) };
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

  // 4. Preserve missing quantitative params naturally at end of body
  if (
    productionSpec?.bodyMode !== 'zero_body' &&
    Array.isArray(checkResult.missingParams) &&
    checkResult.missingParams.length > 0
  ) {
    const appendLine = `补充关键参数：${checkResult.missingParams.slice(0, 6).join(' / ')}`;
    draft.body = `${String(draft.body || '').trim()}\n\n${appendLine}`.trim();
    repaired = true;
  }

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
  const pinnedComment =
    geneCard?.commentFlywheel?.pinnedStyle && geneCard.commentFlywheel.pinnedStyle.length >= 6
      ? geneCard.commentFlywheel.pinnedStyle.includes('粉丝') ||
        geneCard.commentFlywheel.pinnedStyle.includes('补充')
        ? geneCard.commentFlywheel.pinnedStyle
        : `${geneCard.commentFlywheel.pinnedStyle}｜关于「${shortTitle}」你们最纠结哪一点？`
      : `关于「${shortTitle}」大家还有想问的吗？直接报你的情况我挨个回`;

  return {
    pinnedComment,
    quickReplies: [
      { question: '适合我吗 / 会不会踩雷？', reply: '先看自己日常耐受情况，拿不准的话可以先局部试一下' },
      { question: '是不是广呀？', reply: '把优点和真实小槽点都摊开说了，按需参考不硬安利' },
      { question: '具体顺序 / 用量怎么搭？', reply: '精简一点最稳，重点参数都整理在正文和图卡里啦' },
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
          const promptBody = [
            `【候选槽位】${planItem.label}`,
            `【账号基因卡硬约束】\n${buildGeneCardPromptBlock(geneCard)}`,
            `【无损事实包 FactPack】\n定量参数（严禁丢失）：${factPack.quantitativeParams.join('、') || '无'}\n反直觉手法/禁忌：${factPack.counterIntuitiveTips.join('；') || '无'}\n行业安全边界：${factPack.safetyBoundaries.join('；')}`,
            `【选题与内容】主题：${resolvedTopic?.title || task?.title || post?.title}｜切口：${post?.contentPlan?.angle || resolvedTopic?.summary || ''}`,
            `【博主原声/文字体感】${submissionText || '（按主题与事实包自然展开）'}`,
            `【实拍图数】${submissionImages.length} 张`,
            planItem.referenceNoteSnapshot
              ? `【指定参考爆款风格拆解】${JSON.stringify(planItem.referenceNoteSnapshot.styleBreakdown || {})}`
              : '',
            `【商单要求】${
              isAd && adBrief
                ? `品牌=${adBrief.brandName}｜产品=${adBrief.productName}｜卖点=${(adBrief.sellingPoints || []).join('、')}｜必带词=${(adBrief.mustIncludeKeywords || []).join('、')}｜禁词=${(adBrief.forbiddenWords || []).join('、')}`
                : '非商单'
            }`,
            `【目标关键词】${targetKeywords.join('、') || '无'}`,
          ]
            .filter(Boolean)
            .join('\n');

          const sysPrompt =
            contentFormat === 'video_script'
              ? '你是小红书工业化口播编导。严格遵守「账号基因卡硬约束」与「定量参数严禁丢失」原则，禁止任何方括号模板（如【核心亮点】）、AI烂梗（稳得一批/直接拉满/绝绝子）与公关修辞（兜底/托住/稳稳）。只返回合法 JSON：{"title":"<=20字","coverHeadline":"封面大字","body":"配文(0字基因卡留空)","tags":["#标签"],"videoScript":{"hook3s":"","segments":[{"durationSec":12,"spokenText":"","visualTip":""}],"endingCta":""}}'
              : '你是小红书工业化笔记主笔。严格遵守「账号基因卡硬约束」（包含 0 字正文锁、拇指碎行律、标点毛边、标签数）与「定量参数严禁丢失」原则。禁止出现方括号说明书（【核心亮点】等）、AI烂梗与公关润色词（稳稳/兜底/托住/吃进皮里）。合规提醒用老朋友顺嘴半句话表达。只返回合法 JSON：{"title":"<=20字","coverHeadline":"封面大字(用/分行)","body":"小红书正文","tags":["#标签"]}';

          const meta = await callChatCompletionWithMeta(llmConfig, {
            systemPrompt: sysPrompt,
            stableContextBlock: ctxEntry?.stableContextBlock || '',
            userPrompt: promptBody,
            temperature: planItem.kind === 'benchmark_style' ? 0.58 : 0.48,
            timeoutMs: 28_000,
            primaryTimeoutMs: 14_000,
            fastFallbackTimeoutMs: 12_000,
            reasoningEffort: 'low',
            responseFormatJson: true,
          });
          const parsed = meta?.content ? extractJsonObject(meta.content) : null;
          if (parsed && (String(parsed.body || '').trim() || productionSpec.bodyMode === 'zero_body')) {
            draft = {
              ...draft,
              title: clampTitle(String(parsed.title || draft.title), 20),
              coverHeadline: String(parsed.coverHeadline || draft.coverHeadline).trim(),
              body: String(parsed.body ?? draft.body).trim(),
              tags:
                Array.isArray(parsed.tags) && parsed.tags.length > 0
                  ? parsed.tags
                      .map((t) => {
                        const s = String(t || '').trim();
                        return s ? (s.startsWith('#') ? s : `#${s}`) : '';
                      })
                      .filter(Boolean)
                      .slice(0, 10)
                  : draft.tags,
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
      let autoRepairCount = check1.fwReplacedCount > 0 ? check1.fwReplacedCount : 0;

      if (check1.violations > 0) {
        if (effectiveLlm) {
          try {
            const failReasons = check1.checks
              .filter((c) => c.status === 'warn')
              .map((c) => `${c.label}：${c.detail}`)
              .join('；');
            const fixMeta = await callChatCompletionWithMeta(llmConfig, {
              systemPrompt:
                '你是小红书成稿质检返工主笔。仅针对列出的不合格项做最小局部修改，保留原稿口语感与定量参数，返回合法 JSON：{"title":"<=20字","body":"...","tags":["#..."]}',
              userPrompt: `不合格项：${failReasons}\n当前标题：${draft.title}\n当前正文：${draft.body}\n当前标签：${(draft.tags || []).join(' ')}\n必保定量参数：${factPack.quantitativeParams.join('、')}`,
              temperature: 0.2,
              timeoutMs: 16_000,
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
                  .filter(Boolean)
                  .slice(0, 10)
                  .map((t) => `#${t}`);
              }
              repairedBy = 'llm_surgical';
              autoRepairCount += check1.violations;
            }
          } catch {
            // fall through to deterministic repair
          }
        }
        const didDetRepair = applyDeterministicSurgicalRepair({
          draft,
          checkResult: check1,
          geneCard,
          factPack,
          productionSpec,
        });
        if (didDetRepair && repairedBy === 'none') {
          repairedBy = 'deterministic';
          autoRepairCount += check1.violations;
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
            ? `已自动修 ${autoRepairCount} 处并过检`
            : '已过 6 阶质检',
      });

      draft.commentFlywheel = buildCommentFlywheel({ draft, geneCard, topic: resolvedTopic });

      // Stage 4: Visual stream assembly (zero text on raw photos + Playwright 3:4 cards + optional AI fallback)
      const visualSpec = {
        ...productionSpec,
        visualTrack: productionSpec.visualTrack || geneCard.visualTrack,
        cardTemplateId: productionSpec.cardTemplateId || geneCard.cardTemplateId,
      };
      const visRes = await assembleVisualStream({
        productionSpec: visualSpec,
        geneCard,
        factPack,
        draft,
        submissionImages,
        postId: post.id,
        creatorHandle: creator?.xhsHandle || `@${creator?.name || '博主'}`,
        integrationConfig: db?.integrationConfig || {},
        allowAiImageFallback,
      });
      draft.imageUrls = visRes.imageUrls;
      draft.visualItems = visRes.visualItems;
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
