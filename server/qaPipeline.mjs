import { runRedTeamCheck } from './compiler.mjs';
import { inspectImagesWithVlm } from './asrAndVision.mjs';

const XHS_EXTREME_REPLACEMENTS = {
  根治: '慢慢改善',
  '100%有效': '亲测挺稳',
  '100%': '大部分情况',
  医疗级: '偏温和路线',
  全网第一: '我手头用下来很顺手的',
  立竿见影: '用一阵子能看出变化',
  无任何副作用: '相对温和不怎么挑皮',
  永久不反弹: '状态能稳住一阵',
  药妆: '偏精简温和的护肤品',
  最牛: '挺能打',
  全网最低: '性价比还不错',
  绝对有效: '对我这种肤质挺友好',
};

function normalizeForBigrams(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '');
}

function extractBigrams(text) {
  const clean = normalizeForBigrams(text);
  const map = new Map();
  if (clean.length < 2) {
    if (clean.length === 1) map.set(clean, 1);
    return map;
  }
  for (let i = 0; i < clean.length - 1; i++) {
    const gram = clean.slice(i, i + 2);
    map.set(gram, (map.get(gram) || 0) + 1);
  }
  return map;
}

export function computeTextSimilarity(textA, textB) {
  const mapA = extractBigrams(textA);
  const mapB = extractBigrams(textB);
  if (mapA.size === 0 || mapB.size === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (const [k, v] of mapA.entries()) {
    normA += v * v;
    if (mapB.has(k)) dot += v * mapB.get(k);
  }
  for (const v of mapB.values()) {
    normB += v * v;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function runComplianceStage(text, org) {
  let fixed = String(text || '');
  const hits = [];

  for (const [word, replacement] of Object.entries(XHS_EXTREME_REPLACEMENTS)) {
    if (fixed.includes(word)) {
      fixed = fixed.split(word).join(replacement);
      hits.push(`${word}→${replacement}`);
    }
  }

  for (const fw of org?.forbiddenWords || []) {
    const w = String(fw || '').trim();
    if (w && fixed.includes(w)) {
      const rep = XHS_EXTREME_REPLACEMENTS[w] || '挺实在';
      fixed = fixed.split(w).join(rep);
      hits.push(`${w}→${rep}`);
    }
  }

  for (const cw of org?.competitorWords || []) {
    const w = String(cw || '').trim();
    if (w && fixed.includes(w)) {
      fixed = fixed.split(w).join('某热门同类型款');
      hits.push(`竞品词(${w})→某热门同类型款`);
    }
  }

  if (hits.length > 0) {
    return {
      text: fixed,
      replacedCount: hits.length,
      stageResult: {
        stage: 'compliance',
        label: '合规与品牌红线审',
        status: 'yellow',
        summary: `已自动替换 ${hits.length} 处红线词`,
        detail: `已静默替换为安全大白话：${hits.slice(0, 4).join('、')}`,
      },
    };
  }

  return {
    text: fixed,
    replacedCount: 0,
    stageResult: {
      stage: 'compliance',
      label: '合规与品牌红线审',
      status: 'green',
      summary: '无违禁词与竞品风险',
      detail: '已核验小红书极限词库、品牌红线词与竞品词表，全部安全。',
    },
  };
}

function rewriteForDedupFallback(currentBody, creator, userInputText, task) {
  const roleShort = (creator?.roleTitle || '一线顾问').split('·')[0].trim();
  const ownSentence = (userInputText || '').trim();
  const lines = String(currentBody || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const tailLines = lines.slice(-2).join('\n');
  const tagKw = (task?.draft?.tags?.[0] || '#真实体验').replace(/^#/, '');

  const freshOpening = ownSentence
    ? `今天在店里顺手记录一下（${creator?.name || '本人'}真实视角）\n刚才自己上脸试完第一反应：${ownSentence}`
    : `换个角度聊聊 ${tagKw}，站在${roleShort}日常接待踩过的坑说点实在的`;

  const freshMiddle = [
    `1）先看你自己是不是容易出油或换季发红，别别人说好就闭眼跟风`,
    `2）我这边平时接触顾客最多的问题就是叠加太猛，其实精简到 2 步肤感反而舒服很多`,
    `3）真实缺点我也提前讲：追求强香精味或者厚重润感的，这类清爽路线可能不太合你胃口`,
  ].join('\n');

  const freshEnding = tailLines.includes('评论区')
    ? `👇 评论区直接报你目前的肤质和在用的东西，我看到挨个回`
    : `你平时挑 ${tagKw} 最受不了哪种肤感？评论区聊聊`;

  return `${freshOpening}\n\n${freshMiddle}\n\n${freshEnding}`;
}

export async function runFourStageQaPipeline({
  creator,
  org,
  methodology,
  task,
  rawBody,
  userInputText,
  imageFiles,
  allTasks,
  integrationConfig,
  llmRewriteFn,
}) {
  // Stage 1: Vision Check
  const stage1 = await inspectImagesWithVlm(imageFiles, org, integrationConfig);

  // Stage 2: Compliance & Brand Redline
  const compRes = runComplianceStage(rawBody, org);
  let workingText = compRes.text;

  // Stage 3: Human Voice Anti-Slop
  let redTeam = runRedTeamCheck(workingText, methodology, org?.forbiddenWords || []);
  workingText = redTeam.autoFixedText;
  let stage3Note =
    redTeam.issues.length > 0
      ? `自动优化了 ${redTeam.issues.length} 处书面套话/长段落`
      : '口语短句自然，无工业糖精味';

  if (redTeam.humanScore < 85 && typeof llmRewriteFn === 'function') {
    const polished = await llmRewriteFn(
      `请把下面小红书草稿改得更像真人口语聊天（短句换行、去掉一切广告词与书面套话，保留真实信息）：\n\n${workingText}`
    );
    if (polished) {
      const reComp = runComplianceStage(polished, org);
      const reCheck = runRedTeamCheck(reComp.text, methodology, org?.forbiddenWords || []);
      workingText = reCheck.autoFixedText;
      redTeam = reCheck;
      stage3Note = `低于 85 分触发 AI 二次口语润色，当前自然度 ${reCheck.humanScore} 分`;
    }
  }

  const stage3 = {
    stage: 'human_voice',
    label: '活人感质检',
    status: redTeam.humanScore >= 85 && redTeam.issues.length === 0 ? 'green' : 'yellow',
    summary: `活人感 ${redTeam.humanScore} 分`,
    detail: stage3Note,
  };

  // Stage 4: Matrix 14-day Deduplication
  const nowMs = Date.now();
  const fourteenDaysMs = 14 * 24 * 3600 * 1000;
  const peers = (allTasks || []).filter((t) => {
    if (!t || t.id === task?.id || !t.draft?.body) return false;
    if (t.publishedAt) {
      const ts = Date.parse(String(t.publishedAt).replace(' ', 'T'));
      if (!Number.isNaN(ts) && nowMs - ts > fourteenDaysMs) return false;
    }
    if (org?.id) {
      return t.orgId === org.id || t.creatorId !== creator?.id;
    }
    return t.creatorId === creator?.id;
  });

  // Narrow strictly to same org members when org exists
  const scopedPeers = org?.id
    ? peers.filter((t) => t._sameOrg === true)
    : peers.filter((t) => t.creatorId === creator?.id);

  let maxSim = 0;
  let mostSimilarTitle = '';
  for (const p of scopedPeers) {
    const sim = computeTextSimilarity(workingText, p.draft.body);
    if (sim > maxSim) {
      maxSim = sim;
      mostSimilarTitle = p.draft.title || p.title || '同组笔记';
    }
  }

  let stage4;
  if (maxSim > 0.75) {
    const beforePct = Math.round(maxSim * 100);
    let rewritten = null;
    if (typeof llmRewriteFn === 'function') {
      rewritten = await llmRewriteFn(
        `以下小红书草稿与同公司同事近 14 天笔记相似度高达 ${beforePct}%。请完全换一个开头钩子和切入视角重写（保留核心真实体验「${userInputText || ''}」，150~260字短句口语）：\n\n${workingText}`
      );
    }
    if (!rewritten) {
      rewritten = rewriteForDedupFallback(workingText, creator, userInputText, task);
    }
    const afterComp = runComplianceStage(rewritten, org);
    const afterRed = runRedTeamCheck(afterComp.text, methodology, org?.forbiddenWords || []);
    workingText = afterRed.autoFixedText;
    redTeam = afterRed;

    let newMaxSim = 0;
    for (const p of scopedPeers) {
      const sim = computeTextSimilarity(workingText, p.draft.body);
      if (sim > newMaxSim) newMaxSim = sim;
    }
    const afterPct = Math.round(newMaxSim * 100);

    stage4 = {
      stage: 'dedup',
      label: '矩阵 14 天查重审',
      status: 'yellow',
      summary: `原相似 ${beforePct}% → 已换视角降重至 ${afterPct}%`,
      detail: `检测到与「${mostSimilarTitle}」较接近，已自动切换开场视角与表述防矩阵限流。`,
    };
    maxSim = newMaxSim;
  } else {
    const pct = Math.round(maxSim * 100);
    stage4 = {
      stage: 'dedup',
      label: '矩阵 14 天查重审',
      status: 'green',
      summary: `矩阵查重 ${pct}%（安全）`,
      detail: `已与同团队近 14 天 ${scopedPeers.length} 篇笔记完成比对，差异化充足。`,
    };
  }

  const stages = [stage1, compRes.stageResult, stage3, stage4];
  const hasRed = stages.some((s) => s.status === 'red');
  const hasYellow = stages.some((s) => s.status === 'yellow');

  return {
    passed: !hasRed,
    overallStatus: hasRed ? 'red' : hasYellow ? 'yellow' : 'green',
    humanScore: redTeam.humanScore,
    similarityPct: Math.round(maxSim * 100),
    replacedCount: compRes.replacedCount,
    finalBody: workingText,
    stages,
  };
}
