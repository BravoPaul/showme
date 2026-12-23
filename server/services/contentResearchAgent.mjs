import { callChatCompletionWithMeta, extractJsonObject } from './llmService.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';
import { isSkincareContext } from './topicEngine.mjs';
import { buildEvolutionPromptOverlay } from './aiEvolutionService.mjs';

const DEEP_KNOWLEDGE_RE =
  /(?:指南|教程|用法|怎么用|怎么选|区别|对比|攻略|科普|原理|机理|成分|建立耐受|刷酸|传明酸|水杨酸|果酸|壬二酸|杏仁酸|视黄醇|A醇|维C|玻色因|烟酰胺|避坑|三种|四种|几种|全解析|实测对比|红黑榜|选购标准|早C晚A|顺序|叠加|禁忌|翻车|急救)/i;

const COMPARISON_RE = /(?:区别|对比|怎么选|红黑榜|三种|四种|几种|PK|横评|哪款|选哪个)/i;

function canUseLlm(llmConfig) {
  return Boolean(
    llmConfig?.enabled &&
      (String(llmConfig?.geminiApiKey || '').trim() || String(llmConfig?.apiKey || '').trim())
  );
}

export function isDeepKnowledgeTopic({ topic = null, task = null, post = null } = {}) {
  const hay = [
    topic?.title,
    topic?.summary,
    topic?.noteGoalCard?.angle,
    ...(Array.isArray(topic?.noteGoalCard?.outlinePoints) ? topic.noteGoalCard.outlinePoints : []),
    task?.title,
    task?.instruction,
    post?.title,
    post?.contentPlan?.angle,
  ]
    .filter(Boolean)
    .join(' ');
  return DEEP_KNOWLEDGE_RE.test(hay);
}

export function inferResearchDepthType({ topic = null, task = null, post = null } = {}) {
  const hay = [topic?.title, topic?.summary, task?.title, post?.title].filter(Boolean).join(' ');
  if (DEEP_KNOWLEDGE_RE.test(hay)) return 'deep_guide';
  if (COMPARISON_RE.test(hay)) return 'comparison';
  return 'review_experience';
}

export function createPendingAiContentMaterial({ topic = null, task = null, post = null } = {}) {
  return {
    agentName: 'AI 内容研究员',
    status: 'pending',
    version: 0,
    depthType: inferResearchDepthType({ topic, task, post }),
    generatedBy: 'none',
    llmProvider: '',
    summary: '',
    fullResearchText: '',
    sections: [],
    keyDataPoints: [],
    faqAnswers: [],
    safetyNotes: [],
    updatedAt: '',
    revisionHistory: [],
  };
}

function normalizeSections(rawSections = []) {
  if (!Array.isArray(rawSections)) return [];
  return rawSections
    .map((sec) => {
      if (!sec || typeof sec !== 'object') return null;
      const heading = String(sec.heading || sec.title || '').trim();
      const points = (Array.isArray(sec.points) ? sec.points : [])
        .map((p) => String(p || '').trim())
        .filter(Boolean)
        .slice(0, 10);
      if (!heading && points.length === 0) return null;
      return { heading: heading || '核心要点', points };
    })
    .filter(Boolean)
    .slice(0, 10);
}

function buildDeterministicResearchMaterial({
  topic = null,
  task = null,
  post = null,
  creator = null,
  org = null,
  feedbackInstruction = '',
  previousMaterial = null,
} = {}) {
  const skincare = isSkincareContext(creator, org);
  const title = String(topic?.title || task?.title || post?.title || '本篇选题').trim();
  const angle = String(
    post?.contentPlan?.angle || topic?.noteGoalCard?.angle || topic?.summary || ''
  ).trim();
  const outlines = Array.isArray(post?.contentPlan?.outlinePoints)
    ? post.contentPlan.outlinePoints
    : Array.isArray(topic?.noteGoalCard?.outlinePoints)
      ? topic.noteGoalCard.outlinePoints
      : [];
  const borrowed = topic?.borrowedEvidence || post?.borrowedEvidence || null;
  const subText = String(
    task?.submission?.inputText || task?.submission?.asrTranscript || ''
  ).trim();
  const depthType = inferResearchDepthType({ topic, task, post });
  const isAcidTopic = /酸|传明酸|水杨酸|果酸|壬二酸|杏仁酸/.test(title + angle + outlines.join(''));
  const isTranexamicOnly = /传明酸|氨甲环酸/.test(title + angle) && !/水杨酸|果酸|壬二酸|杏仁酸/.test(title + angle);

  const sections = [];
  if (skincare && isTranexamicOnly) {
    sections.push(
      {
        heading: '核心作用机制与特点',
        points: [
          '传明酸（氨甲环酸）通过抑制纤溶酶原激活通路、减少前列腺素等炎症与色素信号，从源头辅助淡化暗沉与新生红印，温和度远高于剥脱类酸。',
          '无光敏性，不属于果酸/水杨酸类剥脱酸，不依赖角质剥脱起效，因此更适合日常早晚维稳提亮。',
        ],
      },
      {
        heading: '常见浓度梯度与形态选择',
        points: [
          '1%~2%：适合干敏皮、新手或日常全脸匀净提亮；刺激风险较低，适合作为入门精华打底。',
          '3%~5%：偏进阶提亮/改善局部暗沉与痘印，建议先在耳后或下颌测试 24 小时无不适再扩大面积。',
          '脂溶性衍生物或复配配方（如搭烟酰胺/维C/光甘草定）：兼顾肤感与渗透稳定性，优先看完整成分表与备案。',
        ],
      },
      {
        heading: '分肤质搭配与使用步骤',
        points: [
          '油痘/混油皮：早间洁面→抗氧精华→传明酸精华→清爽乳液→防晒；晚间可局部配合温和修护产品。',
          '干皮/易敏皮：先做基础保湿水打底，取 2~3 滴薄涂全脸或重点区域，后续叠加神经酰胺保湿霜锁水。',
          '建立节奏：新手第 1 周可隔日使用观察耐受；稳定后可早晚坚持，至少 4~8 周观察肤色匀净度变化。',
        ],
      },
      {
        heading: '搭配禁忌与安全边界',
        points: [
          '避免同一时段与高浓度剥脱酸或高浓度原型 A 醇粗暴叠涂；若皮肤正在急性发红、脱皮或刺痛，先暂停功效精华回归精简修护。',
          '普通化妆品备案的传明酸产品主打辅助提亮与匀净肤色，不可宣称医疗级根治黄褐斑；白天务必做好防晒补涂。',
        ],
      }
    );
  } else if (skincare && isAcidTopic) {
    sections.push(
      {
        heading: '核心原理与机制区别',
        points: [
          '水杨酸（脂溶性）：穿透毛孔溶解油脂与老废角栓，优先针对黑头、白头闭口与出油旺盛区域。',
          '果酸（水溶性）：作用于角质层表面促进剥脱更新，适合粗糙、暗沉与浅层纹理不平。',
          '壬二酸（弱酸/偏抗炎抑菌）：兼顾控油、舒缓红肿痘与淡化新生红印，温和度居中但初用偶有刺痒。',
          '传明酸（氨甲环酸）：偏阻断黑色素信号与辅助匀净肤色，不属于强剥脱酸类，刺激性明显更低。',
        ],
      },
      {
        heading: '常见浓度梯度与肤质分层',
        points: [
          '水杨酸：0.5%~1% 适合新手局部点涂；2% 为常见非处方功效上限，油痘肌建议先局部测试再扩大面积。',
          '果酸：4%~6% 适合偏油耐受皮循序入门；高浓度换肤类不建议居家自行叠加或长时间停留。',
          '壬二酸：10% 偏日常入门，15%~20% 更偏针对性点涂；使用前需确保皮肤完全干爽以降低刺痒感。',
          '敏感/屏障受损期：先暂停剥脱类酸，优先温和修护保湿，待状态稳定后再考虑低频重启。',
        ],
      },
      {
        heading: '建立耐受周期与搭配禁忌',
        points: [
          '新手第 1~2 周：每周 1~2 次，仅晚间局部薄涂（耳后/下颌小范围观察 24 小时无异常再上脸）。',
          '第 3 周起视耐受调整至隔晚 1 次，同一晚避免叠加多种剥脱酸、高浓度 A 醇或磨砂洁面。',
          '白天务必做好精简保湿与硬防晒/防晒霜补涂；若出现持续刺痛、大面积脱皮或灼热感立即停用。',
        ],
      }
    );
  } else {
    sections.push({
      heading: '选题核心信息骨架',
      points: [
        angle || `围绕「${title}」拆解核心原理、适用场景与关键判断标准。`,
        ...outlines.slice(0, 6),
      ].filter(Boolean),
    });
    if (borrowed?.originCorePoint || borrowed?.commentPainPoint) {
      sections.push({
        heading: '参考爆款洞察与读者痛点',
        points: [
          borrowed.originCorePoint ? `原篇核心观点：${borrowed.originCorePoint}` : '',
          borrowed.commentPainPoint ? `读者高频疑问：${borrowed.commentPainPoint}` : '',
          borrowed.adaptationDiff ? `差异化补充方向：${borrowed.adaptationDiff}` : '',
        ].filter(Boolean),
      });
    }
    sections.push({
      heading: '执行与避坑细节',
      points: skincare
        ? [
            '按肤质（油皮/干皮/敏肌）区分上手频率、用量与搭配顺序。',
            '未提供真实实测数据时保持客观成分/配方科普口径，不虚构个人上脸周期。',
            '强调先局部测试、精简打底、白天防晒与异常停用底线。',
          ]
        : [
            '按不同人群/预算/场景给出可直接照着执行的判断步骤。',
            '明确常见误区与真实边界条件，避免空泛总结。',
          ],
    });
  }

  if (subText) {
    sections.push({
      heading: '已关联博主一手素材（需与客观科普区分）',
      points: [subText],
    });
  }

  if (feedbackInstruction) {
    sections.push({
      heading: '运营反馈补充要求',
      points: [`已按运营指令补充方向：${feedbackInstruction}`],
    });
  }

  const fullLines = [`【研究主题】${title}`, angle ? `核心方向：${angle}` : ''];
  for (const sec of sections) {
    fullLines.push('', `## ${sec.heading}`);
    for (const pt of sec.points) fullLines.push(`- ${pt}`);
  }
  if (previousMaterial?.fullResearchText && feedbackInstruction) {
    fullLines.push('', '---', `【基于上一版 v${previousMaterial.version || 1} 反馈迭代】${feedbackInstruction}`);
  }

  const fullResearchText = fullLines.filter((l) => l !== null).join('\n').trim();
  const keyDataPoints = sections
    .flatMap((s) => s.points)
    .filter((pt) => /\d+(?:\.\d+)?[%％分钟小时天周次倍]/.test(pt))
    .slice(0, 8);

  return {
    depthType,
    summary:
      angle ||
      `已完成「${sliceChars(title, 0, 22)}」${
        depthType === 'deep_guide' ? '深度科普与分步用法' : '结构化内容素材'
      }整理。`,
    fullResearchText,
    sections,
    keyDataPoints,
    faqAnswers: borrowed?.commentPainPoint
      ? [{ q: borrowed.commentPainPoint, a: '请结合自身肤质/场景从低频少量开始测试，避免盲目跟风叠加。' }]
      : [],
    safetyNotes: skincare
      ? ['不虚构博主未提供的实测体验', '驻留/防晒类不夸大医疗级根治效果', '敏感期先修护暂停刺激活性物']
      : ['严格区分客观事实与主观体验，不编造未核实参数'],
    generatedBy: 'deterministic',
    llmProvider: '',
  };
}

function stripMarkdownFence(raw) {
  const s = String(raw || '').trim();
  const fenceMatch = /^```(?:markdown|md|json)?\s*\n([\s\S]*?)\n```$/i.exec(s);
  return fenceMatch ? fenceMatch[1].trim() : s;
}

function parseMarkdownResearchOutput(rawText, { fallbackTitle = '', fallbackAngle = '' } = {}) {
  const cleaned = stripMarkdownFence(rawText);
  if (!cleaned || [...cleaned].length < 80) return null;

  // Backward compatibility if model returns JSON
  if (cleaned.startsWith('{')) {
    const parsedJson = extractJsonObject(cleaned);
    if (
      parsedJson &&
      (String(parsedJson.fullResearchText || '').trim().length >= 80 ||
        Array.isArray(parsedJson.sections))
    ) {
      const sections = normalizeSections(parsedJson.sections);
      const fullText =
        String(parsedJson.fullResearchText || '').trim() ||
        sections.map((s) => `## ${s.heading}\n${s.points.map((p) => `- ${p}`).join('\n')}`).join('\n\n');
      return {
        summary: sliceChars(String(parsedJson.summary || fallbackAngle || fallbackTitle).trim(), 0, 160),
        fullResearchText: sliceChars(fullText, 0, 6000),
        sections,
        keyDataPoints: (Array.isArray(parsedJson.keyDataPoints) ? parsedJson.keyDataPoints : [])
          .map((k) => String(k || '').trim())
          .filter(Boolean)
          .slice(0, 12),
        faqAnswers: (Array.isArray(parsedJson.faqAnswers) ? parsedJson.faqAnswers : [])
          .map((it) =>
            it && typeof it === 'object' && it.q && it.a
              ? { q: sliceChars(String(it.q).trim(), 0, 80), a: sliceChars(String(it.a).trim(), 0, 220) }
              : null
          )
          .filter(Boolean)
          .slice(0, 6),
        safetyNotes: (Array.isArray(parsedJson.safetyNotes) ? parsedJson.safetyNotes : [])
          .map((s) => String(s || '').trim())
          .filter(Boolean)
          .slice(0, 6),
      };
    }
  }

  // Native Markdown parsing (zero duplicated JSON fields!)
  const lines = cleaned.split(/\r?\n/);
  let summary = '';
  const hasH2 = lines.some((l) => /^##\s+/.test(l.trim()));
  const headingRe = hasH2 ? /^##\s+(.+)$/ : /^###\s+(.+)$/;

  const sections = [];
  let curSection = null;
  const faqAnswers = [];
  let pendingQ = '';

  const pushPoint = (sec, text) => {
    const cleanPt = String(text || '')
      .replace(/^[-*+•]\s+/, '')
      .replace(/^\d+[.、)）]\s+/, '')
      .trim();
    if (!cleanPt || cleanPt.length < 3) return;
    if (sec.points.length < 10) sec.points.push(cleanPt);
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Extract summary line from blockquote or explicit 核心结论 line
    if (!summary) {
      const sumMatch = /^(?:>\s*)?(?:\*\*)?核心结论(?:\*\*)?[：:]\s*(.+)$/.exec(line);
      if (sumMatch) {
        summary = sumMatch[1].replace(/\*\*/g, '').trim();
        continue;
      }
    }

    const hMatch = headingRe.exec(line);
    if (hMatch) {
      const heading = hMatch[1].replace(/\*\*/g, '').trim();
      curSection = { heading, points: [] };
      sections.push(curSection);
      pendingQ = '';
      continue;
    }

    // Skip top-level H1 title line
    if (/^#\s+/.test(line)) continue;

    if (!curSection) {
      if (!summary && !/^>/.test(line)) {
        summary = line.replace(/\*\*/g, '').trim();
      }
      continue;
    }

    // Parse FAQ pairs inside Q/A lines
    const qMatch = /^(?:[-*+•]\s*)?(?:\*\*)?(?:问|Q\d*|问题)(?:\*\*)?[：:]\s*(.+)$/i.exec(line);
    const aMatch = /^(?:[-*+•]\s*)?(?:\*\*)?(?:答|A\d*|回答)(?:\*\*)?[：:]\s*(.+)$/i.exec(line);
    if (qMatch) {
      pendingQ = qMatch[1].replace(/\*\*/g, '').trim();
      pushPoint(curSection, line.replace(/\*\*/g, ''));
      continue;
    }
    if (aMatch && pendingQ) {
      const ans = aMatch[1].replace(/\*\*/g, '').trim();
      if (faqAnswers.length < 6) {
        faqAnswers.push({ q: sliceChars(pendingQ, 0, 80), a: sliceChars(ans, 0, 220) });
      }
      pendingQ = '';
      pushPoint(curSection, line.replace(/\*\*/g, ''));
      continue;
    }

    // Inline Q: ... A: ...
    if (/[？?]/.test(line) && /答[：:]/.test(line)) {
      const parts = line.split(/答[：:]/);
      const q = parts[0].replace(/^(?:[-*+•]\s*)?(?:问[：:]\s*)?/, '').replace(/\*\*/g, '').trim();
      const a = parts.slice(1).join('答：').replace(/\*\*/g, '').trim();
      if (q && a && faqAnswers.length < 6) {
        faqAnswers.push({ q: sliceChars(q, 0, 80), a: sliceChars(a, 0, 220) });
      }
    }

    if (/^[-*+•]\s+/.test(line) || /^\d+[.、)）]\s+/.test(line) || line.length >= 8) {
      pushPoint(curSection, line.replace(/\*\*/g, ''));
    }
  }

  const normalizedSections = normalizeSections(sections);
  const allPoints = normalizedSections.flatMap((s) => s.points);
  const keyDataPoints = [];
  const dataSeen = new Set();
  for (const pt of allPoints) {
    if (/\d+(?:\.\d+)?\s*(?:%|％|周|次|天|分钟|小时|pH|mg|ml|mL|个月)/i.test(pt)) {
      const short = sliceChars(pt, 0, 90);
      if (!dataSeen.has(short)) {
        dataSeen.add(short);
        keyDataPoints.push(short);
        if (keyDataPoints.length >= 12) break;
      }
    }
  }
  const safetyNotes = [];
  const safeSeen = new Set();
  for (const pt of allPoints) {
    if (/(?:避坑|禁忌|急救|注意|慎用|停用|不建议|避免)/.test(pt)) {
      const short = sliceChars(pt, 0, 100);
      if (!safeSeen.has(short)) {
        safeSeen.add(short);
        safetyNotes.push(short);
        if (safetyNotes.length >= 6) break;
      }
    }
  }

  return {
    summary: sliceChars(summary || fallbackAngle || fallbackTitle, 0, 160),
    fullResearchText: sliceChars(cleaned, 0, 6000),
    sections: normalizedSections,
    keyDataPoints,
    faqAnswers,
    safetyNotes,
  };
}

export async function generateContentResearchMaterial({
  topic = null,
  task = null,
  post = null,
  creator = null,
  org = null,
  db = null,
  llmConfig = null,
  feedbackInstruction = '',
  previousMaterial = null,
  actor = '系统自动',
} = {}) {
  const now = getBeijingNow().label;
  const cleanFeedback = String(feedbackInstruction || '').trim();
  const prevVersion = Number(previousMaterial?.version || 0);
  const prevHistory = Array.isArray(previousMaterial?.revisionHistory)
    ? previousMaterial.revisionHistory
    : [];
  const depthType = inferResearchDepthType({ topic, task, post });
  const skincare = isSkincareContext(creator, org);
  const title = String(topic?.title || task?.title || post?.title || '').trim();
  const angle = String(
    post?.contentPlan?.angle || topic?.noteGoalCard?.angle || topic?.summary || ''
  ).trim();
  const outlines = Array.isArray(post?.contentPlan?.outlinePoints)
    ? post.contentPlan.outlinePoints
    : Array.isArray(topic?.noteGoalCard?.outlinePoints)
      ? topic.noteGoalCard.outlinePoints
      : [];
  const borrowed = topic?.borrowedEvidence || post?.borrowedEvidence || null;
  const subText = String(
    task?.submission?.inputText || task?.submission?.asrTranscript || ''
  ).trim();
  const targetKeywords = [
    ...new Set([
      ...(Array.isArray(post?.contentPlan?.targetKeywords) ? post.contentPlan.targetKeywords : []),
      ...(Array.isArray(topic?.adBrief?.mustIncludeKeywords) ? topic.adBrief.mustIncludeKeywords : []),
    ]),
  ]
    .filter(Boolean)
    .slice(0, 8);

  let built = null;
  const effectiveCfg = llmConfig || db?.llmConfig || null;
  const evoOverlay = buildEvolutionPromptOverlay({
    stage: 'research_material',
    orgId: org?.id || creator?.orgId || '',
    creatorId: creator?.id || '',
    db,
    topicTitle: title,
  });
  if (canUseLlm(effectiveCfg)) {
    try {
      const promptParts = [
        `【研究选题】${title}`,
        angle ? `【核心切口】${angle}` : '',
        outlines.length > 0 ? `【预设要点】\n${outlines.map((p, i) => `${i + 1}. ${p}`).join('\n')}` : '',
        borrowed
          ? `【来源借题依据】原篇观点：${borrowed.originCorePoint || '无'}｜评论痛点：${borrowed.commentPainPoint || '无'}｜差异化方向：${borrowed.adaptationDiff || '无'}`
          : '',
        targetKeywords.length > 0 ? `【关联搜索词】${targetKeywords.join('、')}` : '',
        creator?.personaNotes ? `【面向账号人设参考（仅用于决定视角，不影响研究深度）】${creator.personaNotes}` : '',
        subText
          ? `【博主已回传一手体验（请单独标注并结合，严禁编造额外实测）】\n${subText}`
          : '【博主一手体验】暂无（请完全输出严谨、实用的客观知识/使用指南/对比框架，严禁伪造第一人称上脸经历）',
        previousMaterial?.fullResearchText
          ? `【上一版 v${prevVersion} 研究底稿（请在保留已验证事实基础上按运营反馈升级）】\n${sliceChars(previousMaterial.fullResearchText, 0, 2000)}`
          : '',
        cleanFeedback ? `【本次运营反馈指令（最高优先级，必须逐条落实！）】\n${cleanFeedback}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const sysPrompt = [
        '你是「AI 内容研究员」，只对内容本身的深度、准确性与可执行性负责。',
        '重要声明：你【不需要】考虑小红书字数限制、手机碎行排版、Emoji 或封面卡片模板！那是下游「AI 笔记主笔」和「AI 视觉导演」的工作。',
        '输出格式要求：直接输出干净清晰的中文 Markdown 正文，不要包 JSON，不要包 ``` 代码块，不要重复抄写两遍！',
        depthType === 'deep_guide' || depthType === 'comparison'
          ? '请直接按以下结构扎实展开（总篇幅约 1000~1500 字，干货密集、条理清晰、零空话，达到直接咨询资深专家级水准）：\n> 核心结论：1-2句总结最关键结论\n\n## 一、核心作用机制与特点\n## 二、常见浓度梯度与形态选择\n## 三、分肤质适用建议与早晚搭配\n## 四、建立耐受与具体使用步骤\n## 五、搭配禁忌与翻车急救\n## 六、高频疑问解答（用 问：/ 答： 列出 3 个读者最关心问题）'
          : '请直接输出结构化 Markdown（总篇幅约 600~1100 字）：首行写 `> 核心结论：...`，下方用 3~5 个 `## ` 小节扎实拆解核心判断标准、真实场景差异、执行步骤、避坑提醒与读者常见疑问（问：/ 答：）。',
        skincare
          ? '护肤专业红线：严禁写医疗级根治/线粒体供电夸大词；SLS/ALS 仅属于洁面/洗发水强清洁表活，禁止误写入粉底/面霜；排查香精须扫完整张成分表（通常排末尾）；过敏期卸妆优先温和卸妆乳/凝胶，不建议卸妆水反复擦拭；敏感泛红期禁热毛巾热敷；封包厚敷禁叠高浓度酸/猛药。'
          : '专业红线：严格区分客观事实与个人体验，不虚构未核实数据。',
        evoOverlay.promptBlock || '',
      ]
        .filter(Boolean)
        .join('\n');

      const meta = await callChatCompletionWithMeta(effectiveCfg, {
        systemPrompt: sysPrompt,
        userPrompt: promptParts,
        temperature: 0.35,
        timeoutMs: 115_000,
        primaryTimeoutMs: 85_000,
        fallbackTimeoutMs: 40_000,
        fastFallbackTimeoutMs: 35_000,
        reasoningEffort: 'low',
        responseFormatJson: false,
      });
      const parsedMd = meta?.content
        ? parseMarkdownResearchOutput(meta.content, { fallbackTitle: title, fallbackAngle: angle })
        : null;
      if (parsedMd) {
        built = {
          depthType,
          ...parsedMd,
          generatedBy: 'llm',
          llmProvider: meta.provider || 'deepseek',
        };
      }
    } catch (err) {
      console.warn('[contentResearchAgent] LLM research fallback:', err?.message || err);
    }
  }

  if (!built) {
    built = buildDeterministicResearchMaterial({
      topic,
      task,
      post,
      creator,
      org,
      feedbackInstruction: cleanFeedback,
      previousMaterial,
    });
  }

  const nextVersion = prevVersion + 1;
  const revisionEntry = {
    id: makeId('resrev'),
    version: nextVersion,
    at: now,
    actor: String(actor || '系统自动').trim(),
    instruction: cleanFeedback || (nextVersion === 1 ? '随任务自动并行生成深度内容素材' : '重新生成研究底稿'),
    generatedBy: built.generatedBy,
    ...(built.llmProvider ? { llmProvider: built.llmProvider } : {}),
    summaryPreview: sliceChars(built.summary || '', 0, 80),
    charCount: [...String(built.fullResearchText || '')].length,
  };

  const aiOriginalText =
    previousMaterial?.aiOriginalText ||
    (built.generatedBy === 'llm'
      ? built.fullResearchText
      : previousMaterial?.fullResearchText || built.fullResearchText);

  return {
    agentName: 'AI 内容研究员',
    status: 'ready',
    version: nextVersion,
    ...built,
    aiOriginalText,
    evolutionVersion: evoOverlay.version || 'V1.0',
    updatedAt: now,
    revisionHistory: [...prevHistory, revisionEntry].slice(-30),
  };
}

export function buildManualEditedResearchMaterial({
  previousMaterial = null,
  fullResearchText = '',
  fallbackTitle = '',
  fallbackAngle = '',
  actor = '运营手动编辑',
} = {}) {
  const cleanText = sliceChars(String(fullResearchText || '').trim(), 0, 8000);
  if (!cleanText) {
    throw new Error('素材内容不能为空');
  }
  const now = getBeijingNow().label;
  const prevVersion = Number(previousMaterial?.version || 0);
  const prevHistory = Array.isArray(previousMaterial?.revisionHistory)
    ? previousMaterial.revisionHistory
    : [];
  const nextVersion = prevVersion + 1;

  const nonEmptyLines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const firstLine = (nonEmptyLines[0] || '')
    .replace(/^>\s*(核心结论[:：]\s*)?/, '')
    .replace(/^#+\s*/, '')
    .trim();

  let parsed = null;
  if ([...cleanText].length >= 80) {
    parsed = parseMarkdownResearchOutput(cleanText, {
      fallbackTitle,
      fallbackAngle: fallbackAngle || firstLine,
    });
  }

  const sections =
    parsed && Array.isArray(parsed.sections) && parsed.sections.length > 0
      ? parsed.sections
      : [
          {
            heading: '修订内容',
            points: nonEmptyLines.slice(0, 20),
          },
        ];
  const summary =
    parsed?.summary ||
    sliceChars(firstLine || fallbackAngle || fallbackTitle || '已手动修订素材', 0, 160);

  const revisionEntry = {
    id: makeId('resrev'),
    version: nextVersion,
    at: now,
    actor: String(actor || '运营手动编辑').trim(),
    instruction: '运营手动编辑修订素材',
    generatedBy: 'manual',
    summaryPreview: sliceChars(summary, 0, 80),
    charCount: [...cleanText].length,
  };

  return {
    agentName: 'AI 内容研究员',
    status: 'ready',
    version: nextVersion,
    depthType: previousMaterial?.depthType || 'deep_guide',
    generatedBy: 'manual',
    llmProvider: '',
    summary,
    fullResearchText: cleanText,
    aiOriginalText:
      previousMaterial?.aiOriginalText || previousMaterial?.fullResearchText || '',
    sections,
    keyDataPoints: parsed?.keyDataPoints || [],
    faqAnswers: parsed?.faqAnswers || [],
    safetyNotes: Array.isArray(previousMaterial?.safetyNotes) ? previousMaterial.safetyNotes : [],
    updatedAt: now,
    revisionHistory: [...prevHistory, revisionEntry].slice(-30),
  };
}

export function buildResearchPromptContext(aiContentMaterial) {
  if (!aiContentMaterial || !aiContentMaterial.fullResearchText) return '';
  const parts = [
    `研究结论：${aiContentMaterial.summary || ''}`,
    `内容深度类型：${aiContentMaterial.depthType === 'deep_guide' ? '深度科普/使用指南' : aiContentMaterial.depthType === 'comparison' ? '多品/多方案对比' : '实测体验'}（v${aiContentMaterial.version || 1}）`,
  ];
  if (Array.isArray(aiContentMaterial.keyDataPoints) && aiContentMaterial.keyDataPoints.length > 0) {
    parts.push(`核心定量/事实锚点：${aiContentMaterial.keyDataPoints.join('；')}`);
  }
  parts.push(`完整深度研究底稿：\n${sliceChars(aiContentMaterial.fullResearchText, 0, 2600)}`);
  if (Array.isArray(aiContentMaterial.faqAnswers) && aiContentMaterial.faqAnswers.length > 0) {
    parts.push(
      `高频疑问权威答复：\n${aiContentMaterial.faqAnswers.map((f) => `- 问：${f.q}\n  答：${f.a}`).join('\n')}`
    );
  }
  return parts.filter(Boolean).join('\n\n');
}
