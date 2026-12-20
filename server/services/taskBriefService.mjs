import { callChatCompletionWithMeta, extractJsonObject } from './llmService.mjs';
import { cleanChineseSpeechSpacing, extractCompleteClause } from '../microTaskEngine.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import { sliceChars } from '../utils/ids.mjs';

export const CURATED_BENCHMARK_STYLES = [
  {
    id: 'bench-zaiye',
    handle: '@在野的护肤日历',
    displayName: '在野的护肤日历',
    nicheGroup: 'skincare',
    styleLabel: '白底大字报嘴替 / 实测对比拆解',
    formatSummary: '内行人视角挑事破题，先给结论再拆坑点，短句直给。',
    defaultKeywords: ['精简护肤', '护肤避坑', '实测对比'],
    sourceRef: 'knowledge/accounts/04-26298171083-在野的护肤日历',
  },
  {
    id: 'bench-xingqiba',
    handle: '@星期八约会_脂敏皮实测',
    displayName: '星期八约会（脂敏皮实测）',
    nicheGroup: 'skincare',
    styleLabel: '0滤镜原相机实测 / 病友共情日记',
    formatSummary: '纯原相机真实肤况与时间节点对照，克制温和讲真实体验。',
    defaultKeywords: ['脂敏皮修护', '敏感肌实测', '烂脸急救'],
    sourceRef: 'knowledge/accounts/02-chy1216_-星期八约会_脂敏皮实测',
  },
  {
    id: 'bench-zhishi',
    handle: '@钮祜禄芝士_护肤成分版',
    displayName: '钮祜禄芝士（护肤成分版）',
    nicheGroup: 'skincare',
    styleLabel: '科研备案硬核风 / 成分实拍对照',
    formatSummary: '抠成分与备案凭证说话，客观讲清浓度边界与适配肤质。',
    defaultKeywords: ['成分党', '药监局备案', '护肤硬核拆解'],
    sourceRef: 'knowledge/accounts/11-zhishijiang188-钮祜禄芝士_护肤成分版',
  },
  {
    id: 'bench-kiki',
    handle: '@kiki不吃鱼_成分版',
    displayName: 'kiki不吃鱼（成分版）',
    nicheGroup: 'skincare',
    styleLabel: '全INCI图表分析 / 问答卡片风',
    formatSummary: '大厂打工人视角做清爽Q&A与对比清单，信息密度高好收藏。',
    defaultKeywords: ['成分表解读', '护肤攻略', '精简护肤'],
    sourceRef: 'knowledge/accounts/14-1147181179-kiki不吃鱼_成分版',
  },
  {
    id: 'bench-moyu',
    handle: '@摸鱼的Ep',
    displayName: '摸鱼的Ep',
    nicheGroup: 'skincare',
    styleLabel: '打工牛马锐评 / 成分红横幅榜',
    formatSummary: '接地气打工人吐槽口吻，按红黑榜/梯度快速给出买不买结论。',
    defaultKeywords: ['护肤红黑榜', '成分对比', '平价护肤'],
    sourceRef: 'knowledge/accounts/06-4360471571-摸鱼的Ep',
  },
  {
    id: 'bench-youyu',
    handle: '@忧郁懒大王',
    displayName: '忧郁懒大王',
    nicheGroup: 'skincare',
    styleLabel: '备忘录橙标 / 六宫格细节深扒',
    formatSummary: '极简少字备忘录风+实拍细节圈重点，像随手发给闺蜜看。',
    defaultKeywords: ['护肤备忘录', '自用好物', '避坑清单'],
    sourceRef: 'knowledge/accounts/07-26728900253-忧郁懒大王',
  },
  {
    id: 'bench-zhamo',
    handle: '@炸毛贵妃',
    displayName: '炸毛贵妃',
    nicheGroup: 'skincare',
    styleLabel: '滚屏备忘录课代表 / 抠图对比',
    formatSummary: '连续笔记风整理常见误区，去广感强，适合高收藏干货。',
    defaultKeywords: ['护肤课代表', '护肤误区', '高收藏干货'],
    sourceRef: 'knowledge/accounts/08-1099173775-炸毛贵妃',
  },
  {
    id: 'bench-wusa',
    handle: '@乌萨不奇',
    displayName: '乌萨不奇',
    nicheGroup: 'skincare',
    styleLabel: '毒舌内行人速报 / 白底天蓝大字报',
    formatSummary: '零人设直切痛点，一句拆穿营销话术，适合快节奏观点帖。',
    defaultKeywords: ['内行人说真话', '智商税避雷', '护肤真相'],
    sourceRef: 'knowledge/accounts/09-95063431178-乌萨不奇',
  },
  {
    id: 'bench-zhongguoren',
    handle: '@钟国仁',
    displayName: '钟国仁',
    nicheGroup: 'skincare',
    styleLabel: '配方师急报风 / 实操跟练大字报',
    formatSummary: '研发配方视角解读新品与实操顺序，专业但不端着。',
    defaultKeywords: ['配方师解读', '护肤顺序', '新品实测'],
    sourceRef: 'knowledge/accounts/10-yuding520-钟国仁',
  },
  {
    id: 'bench-aning',
    handle: '@阿宁_护肤版',
    displayName: '阿宁（护肤版）',
    nicheGroup: 'skincare',
    styleLabel: '五色梯度榜 / 红绿可用不可用清单',
    formatSummary: '油痘与刷酸实操分栏清晰，一眼能抄作业的懒人步骤表。',
    defaultKeywords: ['油痘肌护肤', '刷酸教程', '护肤清单'],
    sourceRef: 'knowledge/accounts/12-5250716609-阿宁_护肤版',
  },
  {
    id: 'bench-lixiangfu',
    handle: '@李想富',
    displayName: '李想富',
    nicheGroup: 'skincare',
    styleLabel: '产品经理问答体 / 脂皮上岸实录',
    formatSummary: '用评论问答截屏+真实上岸路径承接共鸣，互动引导自然。',
    defaultKeywords: ['脂溢性皮炎', '护肤问答', '真实上岸'],
    sourceRef: 'knowledge/accounts/13-94184090822-李想富',
  },
  {
    id: 'bench-maocongming',
    handle: '@猫聪明_护肤版',
    displayName: '猫聪明（护肤版）',
    nicheGroup: 'skincare',
    styleLabel: '痛点漫画备忘录 / 高互动接梗',
    formatSummary: '轻快自嘲讲痛点，正文短、留钩子，鼓励评论区对号入座。',
    defaultKeywords: ['护肤痛点', '新手护肤', '真实分享'],
    sourceRef: 'knowledge/accounts/15-49261844832-猫聪明_护肤版',
  },
  {
    id: 'bench-xiduoshi',
    handle: '@关我西多士',
    displayName: '关我西多士',
    nicheGroup: 'skincare',
    styleLabel: '奶白手写便签 / 伪素人反差种草',
    formatSummary: '柔和生活感便签+真实货架/桌面随手拍，反差真实不硬广。',
    defaultKeywords: ['伪素人分享', '手写便签', '桌面好物'],
    sourceRef: 'knowledge/accounts/16-6505309431-关我西多士',
  },
  {
    id: 'bench-huoxingjie',
    handle: '@不老火星姐',
    displayName: '不老火星姐',
    nicheGroup: 'skincare',
    styleLabel: '抓瓶快打口播 / 操盘手大实话',
    formatSummary: '餐桌/手边抓起实物直接开讲，快节奏输出避坑与选购判断。',
    defaultKeywords: ['护肤大实话', '院线选品', '实拍口播'],
    sourceRef: 'knowledge/accounts/01-bulaohuoxingjie-不老火星姐',
  },
  {
    id: 'bench-bantang',
    handle: '@半糖',
    displayName: '半糖',
    nicheGroup: 'skincare',
    styleLabel: '满墙实拍收纳 / 荧光笔重点卡',
    formatSummary: '甜感亲和口吻叠加资深行业经验，画面信息丰富真实可信。',
    defaultKeywords: ['全线测评', '护肤合集', '空瓶回购'],
    sourceRef: 'knowledge/accounts/03-laweitang-半糖',
  },
  {
    id: 'bench-xieshengzi',
    handle: '@谢胜子',
    displayName: '谢胜子',
    nicheGroup: 'skincare',
    styleLabel: '0花字观点切片 / 清醒大女主口吻',
    formatSummary: '少装饰高质感直讲核心认知，金句自然不堆砌形容词。',
    defaultKeywords: ['认知升级', '清醒建议', '真实观点'],
    sourceRef: 'knowledge/accounts/05-Xieshengzi-谢胜子',
  },
  // Cross-industry general benchmarks (never assign skincare benchmarks to non-skincare niches)
  {
    id: 'bench-gen-founder',
    handle: '@一线主理人避坑实拍',
    displayName: '一线主理人避坑实拍（通用）',
    nicheGroup: 'general',
    styleLabel: '不露脸实拍细节 / 过来人避坑大实话',
    formatSummary: '手边真实物件原图+1句行业大白话避雷，去滤镜强信任。',
    defaultKeywords: ['行业避坑', '一线实拍', '大实话'],
    sourceRef: 'general_preset',
  },
  {
    id: 'bench-gen-store',
    handle: '@门店真实选品体验官',
    displayName: '门店真实选品体验官（通用）',
    nicheGroup: 'general',
    styleLabel: '第一视角探店出品 / 对比实拍清单',
    formatSummary: '自然光近景展示真材实料与细节差异，讲清适合谁与不适合谁。',
    defaultKeywords: ['真实体验', '选品避雷', '门店日常'],
    sourceRef: 'general_preset',
  },
  {
    id: 'bench-gen-list',
    handle: '@极简干货清单派',
    displayName: '极简干货清单派（通用）',
    nicheGroup: 'general',
    styleLabel: '备忘录清单体 / 3步抄作业指南',
    formatSummary: '直白短句拆分1-2-3步骤与误区对照，适合新手收藏照做。',
    defaultKeywords: ['干货清单', '新手避坑', '实用教程'],
    sourceRef: 'general_preset',
  },
];

export function isSkincareContext(creator, org) {
  const combined = `${creator?.niche || ''} ${creator?.personaNotes || ''} ${creator?.roleTitle || ''} ${creator?.onboardingProfile?.occupationCategory || ''} ${creator?.onboardingProfile?.occupationDetail || ''} ${org?.industry || ''} ${(org?.seoKeywords || []).join(' ')}`;
  return /护肤|美业|皮肤|油痘|敏肌|洁面|面霜|精华|防晒|修护|成分党|医美|脂皮|刷酸/.test(combined);
}

export function findBenchmarkPresetByHandle(handleOrName) {
  const target = String(handleOrName || '').trim().toLowerCase();
  if (!target) return null;
  return (
    CURATED_BENCHMARK_STYLES.find(
      (b) =>
        b.handle.toLowerCase() === target ||
        b.displayName.toLowerCase() === target ||
        b.handle.replace(/^@/, '').toLowerCase() === target.replace(/^@/, '')
    ) || null
  );
}

export function resolveDefaultBenchmarkForCreator(creator, org = null) {
  const explicitBlogger = String(creator?.defaultBenchmarkBlogger || '').trim();
  const explicitStyle = String(creator?.defaultBenchmarkStyle || '').trim();
  const explicitKeywords = Array.isArray(creator?.defaultKeywords)
    ? creator.defaultKeywords
        .map((k) => String(k || '').replace(/^#/, '').trim())
        .filter(Boolean)
        .slice(0, 8)
    : [];

  if (explicitBlogger) {
    const matched = findBenchmarkPresetByHandle(explicitBlogger);
    return {
      blogger: explicitBlogger,
      style: explicitStyle || matched?.styleLabel || '对标参考博主自然口吻与构图',
      keywords:
        explicitKeywords.length > 0
          ? explicitKeywords
          : matched?.defaultKeywords ||
            (Array.isArray(org?.seoKeywords) ? org.seoKeywords.slice(0, 3) : []),
    };
  }

  const combined = `${creator?.niche || ''} ${creator?.personaNotes || ''} ${creator?.onboardingProfile?.occupationDetail || ''} ${org?.industry || ''}`;
  let chosen;
  if (isSkincareContext(creator, org)) {
    if (/脂敏|玫瑰|敏肌|泛红/.test(combined)) {
      chosen = CURATED_BENCHMARK_STYLES.find((b) => b.id === 'bench-xingqiba');
    } else if (/成分|备案|配方|研发/.test(combined)) {
      chosen = CURATED_BENCHMARK_STYLES.find((b) => b.id === 'bench-zhishi');
    } else if (/油痘|刷酸|脂皮/.test(combined)) {
      chosen = CURATED_BENCHMARK_STYLES.find((b) => b.id === 'bench-aning');
    } else if (/口播|视频/.test(combined)) {
      chosen = CURATED_BENCHMARK_STYLES.find((b) => b.id === 'bench-huoxingjie');
    } else if (/便签|平价|好物/.test(combined)) {
      chosen = CURATED_BENCHMARK_STYLES.find((b) => b.id === 'bench-xiduoshi');
    } else {
      chosen = CURATED_BENCHMARK_STYLES.find((b) => b.id === 'bench-zaiye');
    }
  } else if (/烘焙|甜品|蛋糕|咖啡|餐饮|门店|探店|服装|穿搭|买手|美甲|花艺|母婴/.test(combined)) {
    chosen = CURATED_BENCHMARK_STYLES.find((b) => b.id === 'bench-gen-store');
  } else if (/知识|干货|教程|职场|效率|理财|清单|学习|工具/.test(combined)) {
    chosen = CURATED_BENCHMARK_STYLES.find((b) => b.id === 'bench-gen-list');
  } else {
    chosen = CURATED_BENCHMARK_STYLES.find((b) => b.id === 'bench-gen-founder');
  }

  const fallbackKw = Array.isArray(org?.seoKeywords)
    ? org.seoKeywords
        .map((k) => String(k || '').replace(/^#/, '').trim())
        .filter(Boolean)
        .slice(0, 3)
    : [];

  return {
    blogger: chosen.handle,
    style: explicitStyle || chosen.styleLabel,
    keywords: explicitKeywords.length > 0 ? explicitKeywords : [...(fallbackKw.length ? fallbackKw : chosen.defaultKeywords)],
  };
}

export function normalizeKeywordsList(raw) {
  const items = Array.isArray(raw)
    ? raw
    : String(raw || '')
        .split(/[,，、;；\n\s]+/)
        .filter(Boolean);
  const out = [];
  for (const k of items) {
    const clean = sliceChars(String(k || '').replace(/^#/, '').trim(), 0, 18);
    if (clean && !out.includes(clean)) out.push(clean);
    if (out.length >= 8) break;
  }
  return out;
}

export function sanitizeTaskBriefLayers(raw, fallbackBenchmark = '') {
  if (!raw || typeof raw !== 'object') return null;
  const topic = sliceChars(String(raw.topic || '').trim(), 0, 80);
  const contentDirection = sliceChars(String(raw.contentDirection || '').trim(), 0, 240);
  const targetStyleBlogger = sliceChars(
    String(raw.targetStyleBlogger || fallbackBenchmark || '').trim(),
    0,
    40
  );
  const styleNotes = sliceChars(String(raw.styleNotes || '').trim(), 0, 160);
  const targetKeywords = normalizeKeywordsList(raw.targetKeywords);

  if (!topic && !contentDirection && !targetStyleBlogger && !styleNotes && targetKeywords.length === 0) {
    return null;
  }
  return {
    topic,
    contentDirection,
    targetStyleBlogger,
    styleNotes,
    targetKeywords,
  };
}

export function sanitizeTaskExamples(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const text = sliceChars(String(raw.text || '').trim(), 0, 320);
  const rawUrls = Array.isArray(raw.imageUrls) ? raw.imageUrls : [];
  const imageUrls = [];
  for (const u of rawUrls) {
    const s = String(u || '').trim();
    if (!s) continue;
    if (s.startsWith('/uploads/') || /^https?:\/\//i.test(s)) {
      if (!imageUrls.includes(s)) imageUrls.push(s);
    }
    if (imageUrls.length >= 3) break;
  }
  if (!text && imageUrls.length === 0) return null;
  return {
    text,
    imageUrls,
  };
}

export function buildReservedXhsMarketRecommendation({
  creator = null,
  org = null,
  niche = '',
  benchmarkBlogger = '',
} = {}) {
  const skincare = isSkincareContext({ niche: niche || creator?.niche, ...creator }, org);
  const cleanNiche =
    String(niche || creator?.niche || org?.industry || (skincare ? '护肤实测' : '行业日常')).trim();
  const resolved = resolveDefaultBenchmarkForCreator(creator, org);
  const activeBench = String(benchmarkBlogger || resolved.blogger || '').trim();

  const topics = skincare
    ? [
        `【占位】${cleanNiche}换季精简步骤怎么砍掉智商税`,
        `【占位】成分党视角拆解：高口碑与平价替代到底差在哪`,
        `【占位】真实使用一周后，哪类人反而别跟风买`,
      ]
    : [
        `【占位】${cleanNiche}新手最容易花冤枉钱的 3 个误区`,
        `【占位】一线实拍拆解：同样功能凭什么差这么多`,
        `【占位】预算有限怎么配？过来人给你抄作业清单`,
      ];

  const benchmarkBloggers = (
    skincare
      ? CURATED_BENCHMARK_STYLES.filter((b) => b.nicheGroup === 'skincare').slice(0, 4)
      : CURATED_BENCHMARK_STYLES.filter((b) => b.nicheGroup === 'general')
  ).map((b) => ({
    handle: b.handle,
    styleLabel: b.styleLabel,
    note: b.formatSummary,
  }));

  const keywords = skincare
    ? ['精简护肤', '成分避坑', '真实实测', '换季修护']
    : [sliceChars(cleanNiche, 0, 8), '避坑指南', '真实体验', '省钱清单'].filter(Boolean);

  return {
    status: 'reserved_stub',
    dataSource: 'xhs_market_index_pending',
    todoRef: 'talk/15-暂缓功能归档与高优待开发路线图（含AI审核自学习模块）.md#P0-2',
    message:
      '小红书大盘热词/选题实时抓取与 AI 推荐引擎接口已预留（当前返回静态占位建议供预览交互，正式接入计划见路线图 P0-2）。',
    suggestions: {
      activeBenchmark: activeBench,
      topics,
      benchmarkBloggers,
      keywords,
    },
    generatedAt: getBeijingNow().label,
  };
}

function extractInlineKeywords(text, fallbackKeywords = []) {
  const clean = String(text || '');
  const extracted = [];
  const hashMatches = clean.match(/#([^\s#,，。；;、]+)/g) || [];
  for (const h of hashMatches) {
    const w = sliceChars(h.replace(/^#/, '').trim(), 0, 14);
    if (w && !extracted.includes(w)) extracted.push(w);
  }
  const kwClauseMatch = clean.match(
    /(?:关键词|命中词|热词|标签)(?:\s*(?:尽量|需要|要|命中|带上|包含|设为|为|是|：|:))*\s*([^。！？\n]+)/
  );
  if (kwClauseMatch) {
    for (const piece of kwClauseMatch[1].split(/[,，、\s和与/]+/)) {
      const w = sliceChars(piece.replace(/^[“"「『]|[”"」』]$/g, '').trim(), 0, 14);
      if (w && w.length >= 2 && w.length <= 12 && !extracted.includes(w)) extracted.push(w);
    }
  }
  for (const fk of fallbackKeywords || []) {
    const w = sliceChars(String(fk || '').replace(/^#/, '').trim(), 0, 14);
    if (w && !extracted.includes(w)) extracted.push(w);
  }
  return extracted.slice(0, 6);
}

function buildDeterministicBriefDraft({
  rawBrief,
  topic,
  contentDirection,
  targetStyleBlogger,
  styleNotes,
  targetKeywords,
  creator,
  org,
}) {
  const resolved = resolveDefaultBenchmarkForCreator(creator, org);
  const cleanRaw = cleanChineseSpeechSpacing(rawBrief || '');
  const clauses = cleanRaw
    .split(/[。！？!?；;\n]+/)
    .map((s) => s.replace(/^(嗯+|呃+|啊+|那个|就是说|我想|希望|麻烦|今天)+[，,、\s]*/g, '').trim())
    .filter((s) => s.length >= 3);

  const kwInput = normalizeKeywordsList(targetKeywords);
  const finalKeywords =
    kwInput.length > 0 ? kwInput : extractInlineKeywords(cleanRaw, resolved.keywords);

  const finalTopic =
    sliceChars(String(topic || '').trim(), 0, 60) ||
    (clauses[0] ? sliceChars(extractCompleteClause(clauses[0], 26).replace(/[。！？，,；;]$/, ''), 0, 28) : '') ||
    (creator?.niche ? `${sliceChars(creator.niche, 0, 14)}真实避坑实拍` : '真实日常体验与避坑拆解');

  const finalBenchmark = String(targetStyleBlogger || resolved.blogger || '').trim();
  const benchPreset = findBenchmarkPresetByHandle(finalBenchmark);
  const finalStyleNotes =
    sliceChars(String(styleNotes || '').trim(), 0, 140) ||
    benchPreset?.styleLabel ||
    resolved.style;

  const finalContentDirection =
    sliceChars(String(contentDirection || '').trim(), 0, 220) ||
    (clauses.length > 1 ? sliceChars(clauses.slice(0, 3).join('；'), 0, 180) : cleanRaw ? sliceChars(cleanRaw, 0, 180) : '') ||
    `围绕「${finalTopic}」讲清真实体验与 1 个最容易踩坑的细节，口语直白不端着。`;

  const boundaries = creator?.onboardingProfile?.boundaries || null;
  const photoRule =
    boundaries && boundaries.canShowFace === false
      ? '全程不露脸，自然光拍手部动作或物品近景即可'
      : '自然光下随手拍清晰原图，无需刻意摆拍';
  const voiceRule =
    boundaries && boundaries.canRecordVoice === false
      ? '直接打字写 1~2 句大白话'
      : '用语音或打字说 1~2 句大白话';

  const title = sliceChars(`拍 1 组「${sliceChars(finalTopic, 0, 16)}」实拍并聊 1 句真话`, 0, 32);
  const instructionParts = [
    `${photoRule}，围绕「${finalTopic}」拍 1~2 张真实原图；`,
    `顺带${voiceRule}，重点说清：${sliceChars(finalContentDirection, 0, 72)}`,
    finalKeywords.length > 0 ? `（自然带上关键词：${finalKeywords.slice(0, 4).join('、')}）` : '',
  ].filter(Boolean);

  const exampleText = `参考表达：“我平时做/用这个最常遇到的问题就是……，其实把最关键那 1 步避开就稳很多（顺手带出 ${finalKeywords[0] || finalTopic}），太重/太复杂的反而不建议新手盲冲。”`;
  const criteriaPrompt = `核验实拍图清晰无网图/二维码；文字或口述呼应选题「${sliceChars(finalTopic, 0, 18)}」${finalKeywords.length > 0 ? `，尽量包含关键词：${finalKeywords.slice(0, 4).join('/')}` : ''}。`;

  return {
    topic: finalTopic,
    contentDirection: finalContentDirection,
    targetStyleBlogger: finalBenchmark,
    styleNotes: finalStyleNotes,
    targetKeywords: finalKeywords,
    title,
    instruction: sliceChars(instructionParts.join(''), 0, 220),
    exampleText: sliceChars(exampleText, 0, 200),
    criteriaPrompt,
  };
}

export async function polishOperatorTaskBrief({
  rawBrief = '',
  topic = '',
  contentDirection = '',
  targetStyleBlogger = '',
  styleNotes = '',
  targetKeywords = [],
  creator = null,
  org = null,
  llmConfig = null,
} = {}) {
  const cleanRaw = cleanChineseSpeechSpacing(rawBrief || '');
  const fallback = buildDeterministicBriefDraft({
    rawBrief: cleanRaw,
    topic,
    contentDirection,
    targetStyleBlogger,
    styleNotes,
    targetKeywords,
    creator,
    org,
  });

  if (!llmConfig?.enabled) {
    return {
      ...fallback,
      polishedBy: 'rule_fallback',
      provider: 'disabled',
    };
  }

  const creatorDesc = creator
    ? `${creator.name}（赛道：${creator.niche || org?.industry || '通用日常'}；人设：${sliceChars(creator.personaNotes || '自然真实', 0, 60)}）`
    : '通用小红书博主';
  const benchPreset = findBenchmarkPresetByHandle(fallback.targetStyleBlogger);
  const benchInfo = benchPreset
    ? `${benchPreset.handle}（${benchPreset.styleLabel}；特征：${benchPreset.formatSummary}）`
    : `${fallback.targetStyleBlogger || '默认真实感风格'}（${fallback.styleNotes}）`;

  const systemPrompt = `你是 ShowMe 小红书资深内容总编。运营人员会给你一段比较随性、可能缺少逻辑的口语指令（或零散的三层要素）。
请严格保留运营意图，润色梳理成结构清晰、博主一眼能照着拍/说的任务草稿。
严格约束：
1. 只输出合法 JSON，不要 Markdown 解释文字；
2. 禁止出现“赋能、抓手、闭环、痛点拆解、AI感”这类内部黑话；
3. 给博主看的 title、instruction、exampleText 必须是大白话、具体可执行；
4. 格式如下：
{
  "topic": "核心选题（18字内）",
  "contentDirection": "内容切入与表达重点（120字内）",
  "targetStyleBlogger": "参考对标博主 handle",
  "styleNotes": "风格要点（60字内）",
  "targetKeywords": ["3到6个要尽量命中的搜索关键词，不带#号"],
  "title": "给博主看的任务标题（24字内，直白动作）",
  "instruction": "给博主看的具体动作指引（160字内，含拍摄/口述要点，不提对标博主名或内部审核规则）",
  "exampleText": "一段口语化参考示例话术或拍摄画面描述（120字内）",
  "criteriaPrompt": "给运营审核员看的核验标准（80字内）"
}`;

  const userPrompt = [
    `执行博主：${creatorDesc}`,
    `当前指定对标博主：${benchInfo}`,
    cleanRaw ? `运营随口语音/文字速记：${cleanRaw}` : '',
    topic ? `已填选题：${topic}` : '',
    contentDirection ? `已填内容方向：${contentDirection}` : '',
    normalizeKeywordsList(targetKeywords).length > 0
      ? `已填关键词：${normalizeKeywordsList(targetKeywords).join('、')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const meta = await callChatCompletionWithMeta(llmConfig, {
    systemPrompt,
    userPrompt,
    temperature: 0.35,
    timeoutMs: 20_000,
    primaryTimeoutMs: 15_000,
    reasoningEffort: 'low',
  });

  if (!meta?.content) {
    return {
      ...fallback,
      polishedBy: 'rule_fallback',
      provider: meta?.provider || 'none',
    };
  }

  const parsed = extractJsonObject(meta.content);
  if (!parsed || typeof parsed !== 'object') {
    return {
      ...fallback,
      polishedBy: 'rule_fallback',
      provider: meta.provider || 'none',
    };
  }

  const parsedKeywords = normalizeKeywordsList(parsed.targetKeywords);
  return {
    topic: sliceChars(String(parsed.topic || '').trim(), 0, 60) || fallback.topic,
    contentDirection:
      sliceChars(String(parsed.contentDirection || '').trim(), 0, 240) || fallback.contentDirection,
    targetStyleBlogger:
      sliceChars(String(parsed.targetStyleBlogger || '').trim(), 0, 40) ||
      fallback.targetStyleBlogger,
    styleNotes: sliceChars(String(parsed.styleNotes || '').trim(), 0, 140) || fallback.styleNotes,
    targetKeywords: parsedKeywords.length > 0 ? parsedKeywords : fallback.targetKeywords,
    title: sliceChars(String(parsed.title || '').trim(), 0, 40) || fallback.title,
    instruction:
      sliceChars(String(parsed.instruction || '').trim(), 0, 240) || fallback.instruction,
    exampleText:
      sliceChars(String(parsed.exampleText || '').trim(), 0, 240) || fallback.exampleText,
    criteriaPrompt:
      sliceChars(String(parsed.criteriaPrompt || '').trim(), 0, 140) || fallback.criteriaPrompt,
    polishedBy: 'llm',
    provider: meta.provider || 'llm',
  };
}
