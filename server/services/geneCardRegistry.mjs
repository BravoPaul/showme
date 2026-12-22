import { z } from 'zod';

export const PROTOTYPE_META = {
  'P-A': {
    code: 'P-A',
    name: '纯代码卡片流',
    shortLabel: '纯卡流',
    defaultAnchorLevel: 'L0',
    defaultVisualTrack: 'code_cards',
    description: '0 实拍，100% 由 HTML/CSS 3:4 代码卡片与官图抠图渲染成稿',
  },
  'P-B': {
    code: 'P-B',
    name: '卡片封面 + 极简实拍',
    shortLabel: '卡+实拍',
    defaultAnchorLevel: 'L1',
    defaultVisualTrack: 'code_plus_raw',
    description: '首图代码信息卡扛干货，内页 1~2 张 0 字原相机交互图验真',
  },
  'P-C': {
    code: 'P-C',
    name: '挑事大字报 / 双格拼图',
    shortLabel: '挑事/拼图',
    defaultAnchorLevel: 'L1',
    defaultVisualTrack: 'poster_or_collage',
    description: '1~2 张高留白挑事大字报或无缝双格 0 字原图拼图截流',
  },
  'P-D': {
    code: 'P-D',
    name: '全程 0 花字原相机纪实',
    shortLabel: '原图纪实',
    defaultAnchorLevel: 'L2',
    defaultVisualTrack: 'raw_photos',
    description: '全程原相机 0 字 0 贴纸直出，靠高真实度碎行正文种草',
  },
  'P-E': {
    code: 'P-E',
    name: '防伪配饰口播 / 干声切片',
    shortLabel: '口播切片',
    defaultAnchorLevel: 'L3',
    defaultVisualTrack: 'video_frame',
    description: '竖屏原生帧直出，0 电商花字封面，0 字正文仅挂精准标签',
  },
};

export const AccountGeneCardSchema = z.object({
  id: z.string().min(1),
  xhsId: z.string().default(''),
  name: z.string().min(1),
  isPrototype: z.boolean().default(false),
  prototype: z.enum(['P-A', 'P-B', 'P-C', 'P-D', 'P-E']),
  defaultAnchorLevel: z.enum(['L0', 'L1', 'L2', 'L3']),
  visualTrack: z.enum(['code_cards', 'code_plus_raw', 'poster_or_collage', 'raw_photos', 'video_frame']),
  cardTemplateId: z
    .enum([
      'provocation_poster',
      'ios_memo_grey',
      'red_black_ingredient',
      'three_col_formula',
      'equal_quad_grid',
      'none',
    ])
    .default('ios_memo_grey'),
  zeroTextOnRawPhotos: z.boolean().default(true),
  targetImageCount: z.number().int().min(0).max(12).default(4),
  bodyMode: z.enum(['zero_body', 'short', 'full']).default('full'),
  bodyCharRange: z.tuple([z.number().int().min(0), z.number().int().min(0)]),
  hashtagCount: z.number().int().min(2).max(12).default(8),
  dualTrackHashtags: z.boolean().default(true),
  microEntropy: z.object({
    enabled: z.boolean().default(true),
    thumbLineBreaks: z.boolean().default(false),
    punctuationQuirks: z.array(z.string()).default([]),
    emojiPolicy: z.enum(['zero', 'minimal', 'signature']).default('minimal'),
    asymmetricLength: z.boolean().default(true),
  }),
  bannedPhrases: z.array(z.string()).default([]),
  signatureOpeners: z.array(z.string()).default([]),
  titleFormula: z.string().default(''),
  commentFlywheel: z.object({
    enabled: z.boolean().default(true),
    pinnedStyle: z.string().default('自然补一句真实体验或互动引导'),
    replyLengthRange: z.tuple([z.number().int().min(1), z.number().int().max(80)]).default([4, 24]),
  }),
  summary: z.string().default(''),
  domain: z.enum(['skincare', 'general']).default('skincare'),
});

const RAW_GENE_CARDS = [
  // ---- 5 Generic Reusable Prototypes ----
  {
    id: 'gc_proto_pa',
    xhsId: '',
    name: '通用原型 P-A · 纯代码卡片流',
    isPrototype: true,
    prototype: 'P-A',
    defaultAnchorLevel: 'L0',
    visualTrack: 'code_cards',
    cardTemplateId: 'three_col_formula',
    zeroTextOnRawPhotos: true,
    targetImageCount: 5,
    bodyMode: 'short',
    bodyCharRange: [90, 220],
    hashtagCount: 8,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: false,
      punctuationQuirks: [],
      emojiPolicy: 'minimal',
      asymmetricLength: true,
    },
    bannedPhrases: ['【核心亮点】', '【适合谁】', '【总结】'],
    signatureOpeners: ['直接说结论，省流版整理好了'],
    titleFormula: '精确数量 + 场景痛点 + 省流/对比钩子',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '置顶总结最易踩坑 1 点并引导评论区报错位',
      replyLengthRange: [6, 22],
    },
    summary: '适合无真人出镜的横评盘点、搭配公式与攻略清单，0 实拍由 HTML/CSS 代码卡直出。',
    domain: 'general',
  },
  {
    id: 'gc_proto_pb',
    xhsId: '',
    name: '通用原型 P-B · 卡片封面+极简实拍',
    isPrototype: true,
    prototype: 'P-B',
    defaultAnchorLevel: 'L1',
    visualTrack: 'code_plus_raw',
    cardTemplateId: 'ios_memo_grey',
    zeroTextOnRawPhotos: true,
    targetImageCount: 4,
    bodyMode: 'full',
    bodyCharRange: [150, 320],
    hashtagCount: 8,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: false,
      punctuationQuirks: [],
      emojiPolicy: 'minimal',
      asymmetricLength: true,
    },
    bannedPhrases: ['【核心亮点】', '【适合谁】', '闭眼冲'],
    signatureOpeners: ['刚测完这阵子，把优点和小缺点摊开说'],
    titleFormula: '品类/单品 + 真实人群 + 实测判断',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '补充一个适用边界与劝退人群',
      replyLengthRange: [6, 26],
    },
    summary: '首图代码卡承载核心信息，内页 1~2 张 0 字原相机交互图验真，兼顾转化与信任。',
    domain: 'general',
  },
  {
    id: 'gc_proto_pc',
    xhsId: '',
    name: '通用原型 P-C · 挑事大字报/双格拼图',
    isPrototype: true,
    prototype: 'P-C',
    defaultAnchorLevel: 'L1',
    visualTrack: 'poster_or_collage',
    cardTemplateId: 'provocation_poster',
    zeroTextOnRawPhotos: true,
    targetImageCount: 2,
    bodyMode: 'short',
    bodyCharRange: [120, 260],
    hashtagCount: 8,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: true,
      punctuationQuirks: ['/'],
      emojiPolicy: 'zero',
      asymmetricLength: true,
    },
    bannedPhrases: ['姐妹们冲', '绝绝子', '闭眼入'],
    signatureOpeners: ['说句可能得罪人的大实话'],
    titleFormula: '反问/争议痛点 + 真实态度',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '抛出开放问题吸引两极讨论',
      replyLengthRange: [4, 18],
    },
    summary: '用高留白挑事大字报或 0 字原图双格拼图截流，正文短句碎行直接抛观点。',
    domain: 'general',
  },
  {
    id: 'gc_proto_pd',
    xhsId: '',
    name: '通用原型 P-D · 0花字原相机纪实',
    isPrototype: true,
    prototype: 'P-D',
    defaultAnchorLevel: 'L2',
    visualTrack: 'raw_photos',
    cardTemplateId: 'none',
    zeroTextOnRawPhotos: true,
    targetImageCount: 4,
    bodyMode: 'full',
    bodyCharRange: [180, 380],
    hashtagCount: 8,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: true,
      punctuationQuirks: [],
      emojiPolicy: 'minimal',
      asymmetricLength: true,
    },
    bannedPhrases: ['综上所述', '不得不说', '【核心亮点】'],
    signatureOpeners: ['记录一下这段时间真实的感受'],
    titleFormula: '周期/实测场景 + 真实疑问或结论',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '更新一条最新状态或回应最常见问题',
      replyLengthRange: [4, 20],
    },
    summary: '全程原相机 0 字 0 贴纸直出，严禁压花字，靠高真实感生活细节与长短碎行建立信任。',
    domain: 'general',
  },
  {
    id: 'gc_proto_pe',
    xhsId: '',
    name: '通用原型 P-E · 真人口播/干声切片',
    isPrototype: true,
    prototype: 'P-E',
    defaultAnchorLevel: 'L3',
    visualTrack: 'video_frame',
    cardTemplateId: 'none',
    zeroTextOnRawPhotos: true,
    targetImageCount: 0,
    bodyMode: 'zero_body',
    bodyCharRange: [0, 0],
    hashtagCount: 4,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: false,
      punctuationQuirks: [],
      emojiPolicy: 'zero',
      asymmetricLength: true,
    },
    bannedPhrases: ['哈喽大家好', '求点赞关注', '家人们'],
    signatureOpeners: ['直接甩结论，不绕弯子'],
    titleFormula: '行业反差/认知冲突 + 干脆结论',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '置顶一句核心立场引导评论讨论',
      replyLengthRange: [4, 18],
    },
    summary: '竖屏原生帧直出、0 电商大花字、0 字正文仅挂精准标签，重心在黄金 3 秒口播钩子。',
    domain: 'general',
  },

  // ---- 16 Verified Flagship Account Gene Cards ----
  {
    id: 'gc_01_bulaohuoxingjie',
    xhsId: 'bulaohuoxingjie',
    name: '不老火星姐',
    prototype: 'P-E',
    defaultAnchorLevel: 'L3',
    visualTrack: 'video_frame',
    cardTemplateId: 'none',
    zeroTextOnRawPhotos: true,
    targetImageCount: 0,
    bodyMode: 'zero_body',
    bodyCharRange: [0, 0],
    hashtagCount: 4,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: false,
      punctuationQuirks: [],
      emojiPolicy: 'zero',
      asymmetricLength: true,
    },
    bannedPhrases: ['姐妹们', '哈喽大家好', '稳稳托住皮肉', '长出来的', '杀疯了', '第一个', '第二个'],
    signatureOpeners: ['这三个牌子啊，国内几乎一点广告不打'],
    titleFormula: '冷门高客单反差感短句，0 求赞尾巴',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '只回核心选品问题，干脆利落',
      replyLengthRange: [4, 18],
    },
    summary: '40 岁操盘手快语速口播，翡翠镯+精钢表防伪，0 正文 4 垂类精准标签，转场后绝不报序号。',
    domain: 'skincare',
  },
  {
    id: 'gc_02_chy1216',
    xhsId: 'chy1216_',
    name: '星期八约会（脂敏皮实测',
    prototype: 'P-D',
    defaultAnchorLevel: 'L2',
    visualTrack: 'raw_photos',
    cardTemplateId: 'none',
    zeroTextOnRawPhotos: true,
    targetImageCount: 6,
    bodyMode: 'full',
    bodyCharRange: [220, 460],
    hashtagCount: 8,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: true,
      punctuationQuirks: ['..', '。。。', '？？'],
      emojiPolicy: 'signature',
      asymmetricLength: true,
    },
    bannedPhrases: ['修护比涂抹更好', '彻底治愈', '根治'],
    signatureOpeners: ['先说整体感受 1.效果：⭐⭐⭐⭐'],
    titleFormula: '连测周期 + 高客单痛点反问带感叹号',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '2~12 字无标点冷感回复',
      replyLengthRange: [2, 12],
    },
    summary: '9 年脂敏玫瑰皮病友纪实，全程 0 花字原相机素颜对比，被窝聊天碎行，保留 .. / 。。。 毛边。',
    domain: 'skincare',
  },
  {
    id: 'gc_03_laweitang',
    xhsId: 'laweitang',
    name: '半糖',
    prototype: 'P-D',
    defaultAnchorLevel: 'L1',
    visualTrack: 'raw_photos',
    cardTemplateId: 'none',
    zeroTextOnRawPhotos: true,
    targetImageCount: 4,
    bodyMode: 'full',
    bodyCharRange: [200, 380],
    hashtagCount: 8,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: true,
      punctuationQuirks: ['/', '1:', '2:', '3:', '。。'],
      emojiPolicy: 'zero',
      asymmetricLength: true,
    },
    bannedPhrases: ['促进胶原再生', '确实是干活的', '兜底', '一丁点'],
    signatureOpeners: ['先下结论', '用下来挺惊艳的'],
    titleFormula: '圈内昵称 + 核心成分 + 肤质直白结论',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '顺嘴补一句叠涂或手滑多滴的小细节',
      replyLengthRange: [4, 22],
    },
    summary: '甜妹外壳×10年乙方老炮，收纳墙 0 字原图实拍，斜杠并列+半角冒号 1:/2:/3: 随手敲字节奏。',
    domain: 'skincare',
  },
  {
    id: 'gc_04_zaiye',
    xhsId: '26298171083',
    name: '在野的护肤日历',
    prototype: 'P-C',
    defaultAnchorLevel: 'L1',
    visualTrack: 'poster_or_collage',
    cardTemplateId: 'provocation_poster',
    zeroTextOnRawPhotos: true,
    targetImageCount: 2,
    bodyMode: 'short',
    bodyCharRange: [150, 220],
    hashtagCount: 10,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: true,
      punctuationQuirks: ['/', '???', '——'],
      emojiPolicy: 'zero',
      asymmetricLength: true,
    },
    bannedPhrases: ['姐妹们冲', '绝绝子', '闭眼入', 'yyds'],
    signatureOpeners: ['真的假的？'],
    titleFormula: '单品名 + 到底值不值得入手???',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '—— / 买了 等我用几天回来补充',
      replyLengthRange: [4, 18],
    },
    summary: 'MCN 老板内行人嘴替，P1 白底双层粗黑描边挑事大字报 + P2 湿浴室/桌面裸图，0 Emoji 碎行。',
    domain: 'skincare',
  },
  {
    id: 'gc_05_xieshengzi',
    xhsId: 'Xieshengzi',
    name: '谢胜子',
    prototype: 'P-E',
    defaultAnchorLevel: 'L3',
    visualTrack: 'video_frame',
    cardTemplateId: 'none',
    zeroTextOnRawPhotos: true,
    targetImageCount: 0,
    bodyMode: 'zero_body',
    bodyCharRange: [0, 0],
    hashtagCount: 10,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: false,
      punctuationQuirks: [],
      emojiPolicy: 'zero',
      asymmetricLength: true,
    },
    bannedPhrases: ['宝子们', '哈喽', '点赞收藏'],
    signatureOpeners: ['为什么你的主动得不到机会？'],
    titleFormula: '尖锐认知反问 + 降调灵魂追问',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '留一道二选一思考题拉高评论区讨论',
      replyLengthRange: [6, 26],
    },
    summary: '高智商业大女主直播干声切片，0 花字 0 BGM，0 字正文挂满 10 个议题+品牌标签。',
    domain: 'general',
  },
  {
    id: 'gc_06_moyudeep',
    xhsId: '4360471571',
    name: '摸鱼的Ep',
    prototype: 'P-A',
    defaultAnchorLevel: 'L0',
    visualTrack: 'code_cards',
    cardTemplateId: 'three_col_formula',
    zeroTextOnRawPhotos: true,
    targetImageCount: 6,
    bodyMode: 'short',
    bodyCharRange: [110, 190],
    hashtagCount: 10,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: false,
      punctuationQuirks: ['！！'],
      emojiPolicy: 'minimal',
      asymmetricLength: true,
    },
    bannedPhrases: ['【核心配置】', '【适合谁】', '吃进皮里', '觉得自己贵了一截'],
    signatureOpeners: ['豪横糊就完事！！'],
    titleFormula: '精确数量 + 全家族/全系挑选指南',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '补一条肤质/香型快速对号入座指引',
      replyLengthRange: [5, 22],
    },
    summary: '0 实拍纯官图爆评卡片流，暗深红+赭金双色高亮，香型与特证齐全，严格 0 方括号说明书。',
    domain: 'skincare',
  },
  {
    id: 'gc_07_youyulandawang',
    xhsId: '26728900253',
    name: '忧郁懒大王',
    prototype: 'P-B',
    defaultAnchorLevel: 'L1',
    visualTrack: 'code_plus_raw',
    cardTemplateId: 'ios_memo_grey',
    zeroTextOnRawPhotos: true,
    targetImageCount: 4,
    bodyMode: 'zero_body',
    bodyCharRange: [0, 0],
    hashtagCount: 9,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: true,
      punctuationQuirks: ['！！'],
      emojiPolicy: 'zero',
      asymmetricLength: true,
    },
    bannedPhrases: ['~', '闭口橡皮擦', '不过也把适用边界说清楚', '做产品研究测下来思路真聪明'],
    signatureOpeners: ['值不值得买一篇讲透'],
    titleFormula: '锐评 + 单品名 + 值不值得买一篇讲透',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '直白顺嘴劝退不适合的肤质人群',
      replyLengthRange: [5, 20],
    },
    summary: '无顶栏 #ECEEF0 备忘录灰卡 + 虚化贵妇梳妆台裸手握瓶实拍，0 字正文，0 波浪号 ~。',
    domain: 'skincare',
  },
  {
    id: 'gc_08_zhamaoguifei',
    xhsId: '1099173775',
    name: '炸毛贵妃',
    prototype: 'P-A',
    defaultAnchorLevel: 'L0',
    visualTrack: 'code_cards',
    cardTemplateId: 'three_col_formula',
    zeroTextOnRawPhotos: true,
    targetImageCount: 6,
    bodyMode: 'short',
    bodyCharRange: [100, 200],
    hashtagCount: 10,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: false,
      punctuationQuirks: ['（'],
      emojiPolicy: 'minimal',
      asymmetricLength: true,
    },
    bannedPhrases: ['【搭配】', '【总结】', '稳稳'],
    signatureOpeners: ['死磕一句：'],
    titleFormula: '无广！精确套数 + 品牌神仙搭配公式',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '提醒 1 条最高危搓泥或刺激雷点',
      replyLengthRange: [5, 22],
    },
    summary: '0 实拍省流公式课代表，一页一公式三栏卡（搭配/怎么用/总结），保留未闭合左括号指纹。',
    domain: 'skincare',
  },
  {
    id: 'gc_09_wusabuqi',
    xhsId: '95063431178',
    name: '乌萨不奇',
    prototype: 'P-A',
    defaultAnchorLevel: 'L0',
    visualTrack: 'code_cards',
    cardTemplateId: 'equal_quad_grid',
    zeroTextOnRawPhotos: true,
    targetImageCount: 5,
    bodyMode: 'short',
    bodyCharRange: [120, 230],
    hashtagCount: 10,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: false,
      punctuationQuirks: ['--'],
      emojiPolicy: 'zero',
      asymmetricLength: true,
    },
    bannedPhrases: ['【毒话实评】', '【适合谁】', '闭眼冲'],
    signatureOpeners: ['身边朋友问我怎么挑，我一般直接反问一句：'],
    titleFormula: '内行人只说毒话-锐评这N个单品',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '一句话点破主推款和陪跑款真实分工',
      replyLengthRange: [5, 20],
    },
    summary: '0 实拍零人设毒舌内行人，2×2 等大抠图防软广穿帮 + 四色荧光块连贯毒舌段落。',
    domain: 'skincare',
  },
  {
    id: 'gc_10_zhongguoren',
    xhsId: 'yuding520',
    name: '钟国仁',
    prototype: 'P-B',
    defaultAnchorLevel: 'L1',
    visualTrack: 'code_plus_raw',
    cardTemplateId: 'ios_memo_grey',
    zeroTextOnRawPhotos: true,
    targetImageCount: 4,
    bodyMode: 'full',
    bodyCharRange: [200, 380],
    hashtagCount: 10,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: false,
      punctuationQuirks: ['..', '...'],
      emojiPolicy: 'zero',
      asymmetricLength: true,
    },
    bannedPhrases: ['给它磕一个', '海边暴晒一整天不用补涂', '淡斑神器', '当然也要老实提一句'],
    signatureOpeners: ['干产品经理这几年测过的没有一百也有几十支了'],
    titleFormula: '这几年空瓶回购最多的N支品类，没有之一',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '直男式补一句真实小槽点和适用场景',
      replyLengthRange: [6, 26],
    },
    summary: '男护肤 PM 硬核实测，黑书桌+男生前臂 0 字原图连拍，诚实槽点+顺嘴补涂提醒。',
    domain: 'skincare',
  },
  {
    id: 'gc_11_niuhuluzhishi',
    xhsId: 'zhishijiang188',
    name: '钮祜禄芝士（护肤成分版',
    prototype: 'P-B',
    defaultAnchorLevel: 'L1',
    visualTrack: 'code_plus_raw',
    cardTemplateId: 'ios_memo_grey',
    zeroTextOnRawPhotos: true,
    targetImageCount: 3,
    bodyMode: 'full',
    bodyCharRange: [220, 420],
    hashtagCount: 10,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: false,
      punctuationQuirks: [],
      emojiPolicy: 'minimal',
      asymmetricLength: true,
    },
    bannedPhrases: ['稳坐头把交椅', '线粒体源头', '最后总结诠释硬实力'],
    signatureOpeners: ['内行人锐评，先把最常被问的几个问题摊开说'],
    titleFormula: '内行人锐评 + 单品名（功效问答篇）',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '直接答复版本差异或叠涂顺序',
      replyLengthRange: [6, 24],
    },
    summary: '5 年 PM 高审美问答，暖驼麂皮绒流淌 0 字实拍，非对称 Q&A 篇幅，严禁总结尾巴。',
    domain: 'skincare',
  },
  {
    id: 'gc_12_aning',
    xhsId: '5250716609',
    name: '阿宁（护肤版）',
    prototype: 'P-B',
    defaultAnchorLevel: 'L1',
    visualTrack: 'code_plus_raw',
    cardTemplateId: 'ios_memo_grey',
    zeroTextOnRawPhotos: true,
    targetImageCount: 5,
    bodyMode: 'short',
    bodyCharRange: [110, 190],
    hashtagCount: 9,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: false,
      punctuationQuirks: [],
      emojiPolicy: 'zero',
      asymmetricLength: true,
    },
    bannedPhrases: ['我宣布', '巨巨巨高', '真抗老'],
    signatureOpeners: ['不指望真抗老淡深纹，当维稳大碗罐挺踏实'],
    titleFormula: '辣评 + 单品名：性价比大碗体感钩子',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '补一句不同肤质可用/不可用提醒',
      replyLengthRange: [5, 22],
    },
    summary: '0 Emoji 浅灰攻略卡 + 书桌大罐与手腕 0 字实拍，客观祛魅不喊麦。',
    domain: 'skincare',
  },
  {
    id: 'gc_13_lixiangfu',
    xhsId: '94184090822',
    name: '李想富',
    prototype: 'P-A',
    defaultAnchorLevel: 'L0',
    visualTrack: 'code_cards',
    cardTemplateId: 'equal_quad_grid',
    zeroTextOnRawPhotos: true,
    targetImageCount: 6,
    bodyMode: 'short',
    bodyCharRange: [90, 190],
    hashtagCount: 4,
    dualTrackHashtags: false,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: true,
      punctuationQuirks: [],
      emojiPolicy: 'zero',
      asymmetricLength: true,
    },
    bannedPhrases: ['【免责声明】', '建议及时就医诊治'],
    signatureOpeners: ['刚下班抽空翻了眼上篇，底下已经回了上百条'],
    titleFormula: '精准问题肌词 + 可用品类（0 品牌剧透）',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '只回答粉丝宝宝哦（都会回的，一批一批集中回）',
      replyLengthRange: [4, 18],
    },
    summary: '5 年护肤 PM 脂皮问答飞轮，0 实拍美修/清单卡片，正文 0 Emoji 0 品牌剧透，单处顺嘴医嘱。',
    domain: 'skincare',
  },
  {
    id: 'gc_14_kikibuchiyu',
    xhsId: '1147181179',
    name: 'kiki不吃鱼（成分版）',
    prototype: 'P-B',
    defaultAnchorLevel: 'L1',
    visualTrack: 'code_plus_raw',
    cardTemplateId: 'red_black_ingredient',
    zeroTextOnRawPhotos: true,
    targetImageCount: 3,
    bodyMode: 'full',
    bodyCharRange: [180, 340],
    hashtagCount: 10,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: false,
      punctuationQuirks: ['[向右R]', '1⃣️', '2⃣️', '0⃣️'],
      emojiPolicy: 'signature',
      asymmetricLength: true,
    },
    bannedPhrases: ['【核心亮点】', '直接拉满', '稳得一批'],
    signatureOpeners: ['开麦辣评，把配方里的偷懒点直接挑明'],
    titleFormula: '开麦辣评，单品名值不值得买？',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '用 3 行短句补清适合三类人',
      replyLengthRange: [5, 22],
    },
    summary: '红黑双条成分封面 + 左前臂一笔厚涂 0 字原图，保留 [向右R] / 0⃣️ 符号指纹，满配 10 标签。',
    domain: 'skincare',
  },
  {
    id: 'gc_15_maocongming',
    xhsId: '49261844832',
    name: '猫聪明（护肤版）',
    prototype: 'P-A',
    defaultAnchorLevel: 'L0',
    visualTrack: 'code_cards',
    cardTemplateId: 'three_col_formula',
    zeroTextOnRawPhotos: true,
    targetImageCount: 5,
    bodyMode: 'full',
    bodyCharRange: [200, 380],
    hashtagCount: 8,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: true,
      punctuationQuirks: ['1️⃣', '2️⃣'],
      emojiPolicy: 'minimal',
      asymmetricLength: true,
    },
    bannedPhrases: ['效果显著', '【注意事项】', '导语'],
    signatureOpeners: ['1️⃣ 早上护肤 / 第一步'],
    titleFormula: '大V/主题 + 最新痛点教程省流版！！',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '直接补充 1 个最易忽略的秒数或禁忌阈值',
      replyLengthRange: [4, 20],
    },
    summary: '0 实拍省流课代表，正文 0 寒暄直起步骤，100% 无损继承精确秒数、剂量与禁用阈值。',
    domain: 'skincare',
  },
  {
    id: 'gc_16_guanwoxiduoshi',
    xhsId: '6505309431',
    name: '关我西多士',
    prototype: 'P-C',
    defaultAnchorLevel: 'L1',
    visualTrack: 'poster_or_collage',
    cardTemplateId: 'none',
    zeroTextOnRawPhotos: true,
    targetImageCount: 1,
    bodyMode: 'full',
    bodyCharRange: [180, 340],
    hashtagCount: 10,
    dualTrackHashtags: true,
    microEntropy: {
      enabled: true,
      thumbLineBreaks: true,
      punctuationQuirks: [],
      emojiPolicy: 'zero',
      asymmetricLength: true,
    },
    bannedPhrases: ['营养吃进去越多', '屏障被养好了', '笑死', 'hhhh', '#烂脸救星#'],
    signatureOpeners: ['在我这儿就像部门里那个平时不出声'],
    titleFormula: '换季场景 + 口语化动作建议（0 编号）',
    commentFlywheel: {
      enabled: true,
      pinnedStyle: '顺嘴劝退拿热毛巾敷脸或底下叠猛药',
      replyLengthRange: [4, 18],
    },
    summary: '黑货架×局部厚敷 0 字上下双格拼图，老社畜比喻+无编号长短碎行，全篇 0 Emoji。',
    domain: 'skincare',
  },
];

export const GENE_CARD_REGISTRY = RAW_GENE_CARDS.map((card) => AccountGeneCardSchema.parse(card));

const GENE_CARD_BY_ID = new Map(GENE_CARD_REGISTRY.map((c) => [c.id, c]));

function normalizeKey(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/[（）()_\-\s·•/／｜|]+/g, '')
    .trim();
}

export function listGeneCards({ includePrototypes = true } = {}) {
  return includePrototypes
    ? [...GENE_CARD_REGISTRY]
    : GENE_CARD_REGISTRY.filter((c) => !c.isPrototype);
}

export function getGeneCardById(id) {
  const clean = String(id || '').trim();
  if (!clean) return null;
  return GENE_CARD_BY_ID.get(clean) || null;
}

export function getPrototypeGeneCard(prototype = 'P-B') {
  const map = {
    'P-A': 'gc_proto_pa',
    'P-B': 'gc_proto_pb',
    'P-C': 'gc_proto_pc',
    'P-D': 'gc_proto_pd',
    'P-E': 'gc_proto_pe',
  };
  return GENE_CARD_BY_ID.get(map[prototype] || 'gc_proto_pb');
}

export function resolveGeneCardByMatch({ id = '', name = '', xhsId = '' } = {}) {
  if (id) {
    const exact = getGeneCardById(id);
    if (exact) return exact;
  }
  const idKey = normalizeKey(xhsId);
  if (idKey) {
    const byXhs = GENE_CARD_REGISTRY.find(
      (c) => !c.isPrototype && c.xhsId && normalizeKey(c.xhsId) === idKey
    );
    if (byXhs) return byXhs;
  }
  const nameKey = normalizeKey(name);
  if (nameKey) {
    const exactName = GENE_CARD_REGISTRY.find(
      (c) => !c.isPrototype && normalizeKey(c.name) === nameKey
    );
    if (exactName) return exactName;
    const fuzzy = GENE_CARD_REGISTRY.find((c) => {
      if (c.isPrototype) return false;
      const ck = normalizeKey(c.name);
      return ck && (ck.includes(nameKey) || (nameKey.length >= 2 && nameKey.includes(ck)));
    });
    if (fuzzy) return fuzzy;
  }
  return null;
}

export function resolveGeneCardForCreator(creator, { fallbackPrototype = 'P-B' } = {}) {
  if (creator?.geneCardId) {
    const mounted = getGeneCardById(creator.geneCardId);
    if (mounted) return mounted;
  }
  const matched = resolveGeneCardByMatch({
    name: creator?.name || '',
    xhsId: creator?.xhsAccountId || creator?.xhsDiagnosis?.xhsUserId || '',
  });
  if (matched) return matched;
  return getPrototypeGeneCard(fallbackPrototype);
}

export function resolveGeneCardForBenchmark(bm, { fallbackPrototype = 'P-A' } = {}) {
  if (bm?.geneCardId) {
    const mounted = getGeneCardById(bm.geneCardId);
    if (mounted) return mounted;
  }
  const matched = resolveGeneCardByMatch({
    name: bm?.nickname || bm?.targetName || bm?.rawInput || '',
    xhsId: bm?.xhsUserId || bm?.targetXhsId || bm?.rawInput || '',
  });
  if (matched) return matched;
  return getPrototypeGeneCard(fallbackPrototype);
}

export function buildGeneCardPromptBlock(card) {
  if (!card) return '';
  const me = card.microEntropy || {};
  const rules = [
    `基因卡：${card.name}（原型 ${card.prototype} / 视觉轨 ${card.visualTrack} / 默认锚点 ${card.defaultAnchorLevel}）`,
    `正文约束：${
      card.bodyMode === 'zero_body'
        ? '严格 0 字正文（body 留空字符串，仅保留话题标签）'
        : `目标字数 ${card.bodyCharRange[0]}~${card.bodyCharRange[1]} 字`
    }`,
    `标题公式：${card.titleFormula || '自然口语痛点直陈，<=20字'}`,
    `标签规格：输出 ${card.hashtagCount} 个精准话题标签${
      card.dualTrackHashtags ? '（双轨：泛流量池 + 品牌/产品/场景长尾词）' : ''
    }`,
    `排版毛边：${
      me.thumbLineBreaks
        ? '启用手机拇指碎行（4~20 字短行换行，拆散 4~6 行书面散文段）'
        : '短段清晰易扫读，不强行堆碎行'
    }${
      Array.isArray(me.punctuationQuirks) && me.punctuationQuirks.length > 0
        ? `；保留原生标点习惯：${me.punctuationQuirks.join(' / ')}`
        : ''
    }；表情策略：${
      me.emojiPolicy === 'zero'
        ? '全篇严格 0 Emoji'
        : me.emojiPolicy === 'signature'
          ? '克制使用 1~2 个标志符号'
          : '极少量自然表情'
    }`,
    card.signatureOpeners?.length
      ? `起手参照（借鉴语气不照抄）：${card.signatureOpeners.join(' ｜ ')}`
      : '',
    card.bannedPhrases?.length ? `该号禁用表达：${card.bannedPhrases.join('、')}` : '',
    `评论区首评风格：${card.commentFlywheel?.pinnedStyle || '自然补一句提醒与互动'}`,
  ].filter(Boolean);
  return rules.join('\n');
}
