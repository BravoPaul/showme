import { callChatCompletionWithMeta, extractJsonObject } from './llmService.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';
import { isSkincareContext } from './topicEngine.mjs';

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

  const sections = [];
  if (skincare && isAcidTopic) {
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
        depthType === 'deep_guide' || depthType === 'comparison'
          ? '本篇为科普/使用指南/对比类选题，请尽量详尽扎实（fullResearchText 建议 800~1800 字）：必须写透 ①核心机制与本质区别 ②常见浓度/规格/版本分层与适用人群 ③分步上手流程/建立耐受频率/用量顺序 ④黄金搭配与禁忌冲突 ⑤常见翻车症状与安全急救边界 ⑥高频读者疑问直答。'
          : '请充分挖掘选题背后的实用细节、决策标准、避坑要点与真实场景差异（fullResearchText 建议 500~1200 字），绝不要停留在表面口号。',
        skincare
          ? '护肤专业红线：严禁写医疗级根治/线粒体供电夸大词；SLS/ALS 仅属于洁面/洗发水强清洁表活，禁止误写入粉底/面霜；排查香精须扫完整张成分表（通常排末尾）；过敏期卸妆优先温和卸妆乳/凝胶，不建议卸妆水反复擦拭；敏感泛红期禁热毛巾热敷；封包厚敷禁叠高浓度酸/猛药。'
          : '专业红线：严格区分客观事实与个人体验，不虚构未核实数据。',
        '只返回合法 JSON：{"summary":"1-2句核心结论","fullResearchText":"完整无删减深度研究底稿（清晰分段）","sections":[{"heading":"模块标题","points":["具体可执行要点"]}],"keyDataPoints":["含数字/频率/浓度的硬核数据"],"faqAnswers":[{"q":"读者常见问题","a":"专业准确回答"}],"safetyNotes":["关键安全/边界提醒"]}',
      ].join('\n');

      const meta = await callChatCompletionWithMeta(effectiveCfg, {
        systemPrompt: sysPrompt,
        userPrompt: promptParts,
        temperature: 0.35,
        timeoutMs: 45_000,
        primaryTimeoutMs: 26_000,
        fastFallbackTimeoutMs: 18_000,
        reasoningEffort: 'low',
        responseFormatJson: true,
      });
      const parsed = meta?.content ? extractJsonObject(meta.content) : null;
      if (parsed && (String(parsed.fullResearchText || '').trim().length >= 80 || Array.isArray(parsed.sections))) {
        const sections = normalizeSections(parsed.sections);
        const fullText = String(parsed.fullResearchText || '').trim() ||
          sections.map((s) => `## ${s.heading}\n${s.points.map((p) => `- ${p}`).join('\n')}`).join('\n\n');
        built = {
          depthType,
          summary: sliceChars(String(parsed.summary || angle || title).trim(), 0, 140),
          fullResearchText: sliceChars(fullText, 0, 4000),
          sections,
          keyDataPoints: (Array.isArray(parsed.keyDataPoints) ? parsed.keyDataPoints : [])
            .map((k) => String(k || '').trim())
            .filter(Boolean)
            .slice(0, 12),
          faqAnswers: (Array.isArray(parsed.faqAnswers) ? parsed.faqAnswers : [])
            .map((it) =>
              it && typeof it === 'object' && it.q && it.a
                ? { q: sliceChars(String(it.q).trim(), 0, 80), a: sliceChars(String(it.a).trim(), 0, 200) }
                : null
            )
            .filter(Boolean)
            .slice(0, 6),
          safetyNotes: (Array.isArray(parsed.safetyNotes) ? parsed.safetyNotes : [])
            .map((s) => String(s || '').trim())
            .filter(Boolean)
            .slice(0, 6),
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

  return {
    agentName: 'AI 内容研究员',
    status: 'ready',
    version: nextVersion,
    ...built,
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
