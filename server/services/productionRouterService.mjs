import { z } from 'zod';
import { sliceChars } from '../utils/ids.mjs';
import { isSkincareContext } from './topicEngine.mjs';
import {
  getGeneCardById,
  PROTOTYPE_META,
  resolveGeneCardForCreator,
} from './geneCardRegistry.mjs';

export const PSEUDO_ANCHOR_PATTERNS = [
  {
    code: 'static_packaging_shot',
    label: '纯包装/静物摆拍',
    regex: /(?<!不用|无需|免|别|不要|不必)(拍|补拍|拍摄).{0,10}(未拆封|单瓶静物|全家福平铺|包装背面|成分表拍照|外包装|空瓶对比|膏体微距|微距特写|静物平铺|搭景摆拍|摆拍)/i,
    replacementHint: '改为由运营上传品牌官图或复用机构 SKU 官图库，严禁让博主摆拍静物/空瓶对比/微距',
  },
  {
    code: 'copy_ingredients',
    label: '抄录成分/查备案',
    regex: /(?<!不用|无需|免|别|不要|不必)(抄|整理|截图|查询|核对).{0,8}(全成分|成分表|备案号|药监局|美丽修行)/i,
    replacementHint: '改为录入商单 Brief 或 SKU 事实库，自动注入 FactPack',
  },
  {
    code: 'clean_room_staging',
    label: '重整房间/搭景摆拍',
    regex: /(?<!不用|无需|免|别|不要|不必)(收拾|整理|清理|重整).{0,8}(房间|梳妆台|浴室|桌面|背景|货架)|(?<!不用|无需|免|别|不要|不必)(搭景摆拍|搭景|摆拍|静物平铺|膏体微距|空瓶对比)/i,
    replacementHint: '强调“背景不用收拾！直接在真实居家环境原相机直拍”',
  },
  {
    code: 'manual_edit_collage',
    label: '博主手工修图拼图加字',
    regex: /(?<!不用|无需|免|别|不要|不必)(美图|修图|加花字|贴花字|贴纸|加滤镜|自己拼图|画箭头|标价格)/i,
    replacementHint: '实拍图一律要求原相机 0 字 0 滤镜直传，拼图与卡片由后台渲染引擎合成',
  },
  {
    code: 'write_full_draft',
    label: '手写完整初稿或背长稿',
    regex: /(?<!不用|无需|免|别|不要|不必)(手写|写一篇|写出|背诵).{0,8}(完整初稿|几百字文案|长篇逐字稿|脚本全文)/i,
    replacementHint: '改为让博主发 15~35 秒随口微信语音，由 AI 流水线扩写成稿',
  },
];

export const ProductionSpecSchema = z.object({
  prototype: z.enum(['P-A', 'P-B', 'P-C', 'P-D', 'P-E']),
  prototypeName: z.string(),
  anchorLevel: z.enum(['L0', 'L1', 'L2', 'L3']),
  anchorLabel: z.string(),
  visualTrack: z.enum(['code_cards', 'code_plus_raw', 'poster_or_collage', 'raw_photos', 'video_frame']),
  cardTemplateId: z.enum([
    'provocation_poster',
    'ios_memo_grey',
    'red_black_ingredient',
    'three_col_formula',
    'equal_quad_grid',
    'none',
  ]),
  zeroTextOnRawPhotos: z.boolean(),
  targetImageCount: z.number().int().min(0).max(12),
  bodyMode: z.enum(['zero_body', 'short', 'full']),
  hashtagCount: z.number().int().min(2).max(12),
  domain: z.enum(['skincare', 'general']),
  geneCardId: z.string(),
  geneCardName: z.string(),
  requireImage: z.boolean(),
  minImages: z.number().int().min(0).max(6),
  maxImages: z.number().int().min(0).max(6),
  requireTextOrVoice: z.boolean(),
  creatorTaskCard: z.object({
    photoAction: z.string(),
    voicePrompts: z.array(z.string()),
    oneScreenText: z.string(),
  }),
  pseudoAnchorWarnings: z.array(
    z.object({
      code: z.string(),
      label: z.string(),
      snippet: z.string(),
      replacementHint: z.string(),
    })
  ),
  isAd: z.boolean(),
  routedAt: z.string(),
});

const ANCHOR_LABELS = {
  L0: 'L0 零实拍拍板（≤30秒）',
  L1: 'L1 单点交互原图+语音（1.5~3分钟）',
  L2: 'L2 跨周期纪实原图+语音（3~5分钟）',
  L3: 'L3 防伪配饰口播/切片（0~5分钟）',
};

export function detectPseudoAnchors(text) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  const hits = [];
  for (const rule of PSEUDO_ANCHOR_PATTERNS) {
    const m = rule.regex.exec(raw);
    if (m) {
      hits.push({
        code: rule.code,
        label: rule.label,
        snippet: m[0],
        replacementHint: rule.replacementHint,
      });
    }
  }
  return hits;
}

export function sanitizePseudoAnchors(text) {
  let clean = String(text || '').trim();
  const warnings = detectPseudoAnchors(clean);
  if (warnings.length === 0) return { text: clean, warnings: [] };

  for (const rule of PSEUDO_ANCHOR_PATTERNS) {
    const globalRe = new RegExp(rule.regex.source, rule.regex.flags.includes('g') ? rule.regex.flags : `${rule.regex.flags}g`);
    clean = clean.replace(globalRe, (matched) => {
      if (rule.code === 'clean_room_staging') return '不用收拾背景直接随手拍';
      if (rule.code === 'manual_edit_collage') return '原相机 0 字 0 滤镜直传';
      if (rule.code === 'write_full_draft') return '发 20 秒随口语音说真实体感';
      if (rule.code === 'copy_ingredients') return '不用查抄成分表（后台自动读取）';
      if (rule.code === 'static_packaging_shot') return '拍使用交互瞬间（免摆拍静物）';
      return matched;
    });
  }
  clean = clean
    .replace(/免\s*不用/g, '不用')
    .replace(/不用\s*背景不用/g, '背景不用')
    .replace(/无需\s*不用/g, '无需')
    .replace(/别\s*背景不用/g, '背景不用');
  return { text: clean.replace(/\s{2,}/g, ' ').trim(), warnings };
}

function inferPrototypeFromTopic({ topic, contentFormat, geneCard }) {
  if (geneCard && !geneCard.isPrototype) return geneCard.prototype;
  if (contentFormat === 'video_script') return 'P-E';
  const hay = `${topic?.title || ''} ${topic?.summary || ''} ${topic?.whyThisWorks || ''}`;
  if (/横评|盘点|合集|公式|搭配|红黑榜|榜|清单|课代表|美修/.test(hay)) return 'P-A';
  if (/到底值不值得|真的假的|挑事|厚敷|反差|求助/.test(hay)) return 'P-C';
  if (/连用|连照|周期|记录|打卡|第\d+天|烂脸|退红/.test(hay)) return 'P-D';
  return geneCard?.prototype || 'P-B';
}

function buildCompactTaskCard({ anchorLevel, topic, canShowFace, canRecordVoice, isAd }) {
  const shortTitle = sliceChars(String(topic?.title || '本期主题').trim(), 0, 12);
  const voiceAction = canRecordVoice ? '发 15~30 秒语音' : '打字 2 句大白话';

  if (anchorLevel === 'L0') {
    const voicePrompts = [
      `这题「${shortTitle}」你最想站哪边？`,
      '最推荐或最劝退哪 1 个点？',
    ];
    const oneScreenText = sliceChars(
      `免拍图！${voiceAction}拍板：①${voicePrompts[0]}②${voicePrompts[1]}`,
      0,
      80
    );
    return { photoAction: '0 张照片（后台自动渲染卡片）', voicePrompts, oneScreenText };
  }

  if (anchorLevel === 'L2') {
    const photoAction = canShowFace
      ? '相册直选 3~6 张不同时期原相机原图（0 字 0 滤镜）'
      : '相册直选 3~6 张局部/使用记录原图（不露脸，0 字 0 滤镜）';
    const voicePrompts = [
      '最初最痛的状态和第几天有变化？',
      '中间偷懒或踩雷的小细节？',
      '最劝退哪类人？',
    ];
    const oneScreenText = sliceChars(
      `选 3~6 张原图（0 字不修）+${voiceAction}：时间线、变化、劝退点`,
      0,
      80
    );
    return { photoAction, voicePrompts, oneScreenText };
  }

  if (anchorLevel === 'L3') {
    const voicePrompts = [
      `先确认你对「${shortTitle}」的 1 句反差观点`,
      isAd ? '最想自然带出哪个真实使用细节？' : '最想吐槽哪个行业常见误区？',
    ];
    const oneScreenText = sliceChars(
      `免拍产品图！${voiceAction}定核心态度，按提词稿一镜录 60~90 秒即可`,
      0,
      80
    );
    return { photoAction: '0 张静物图（按提词稿一镜录制口播或切片）', voicePrompts, oneScreenText };
  }

  // L1 default
  const photoAction = canShowFace
    ? '不用收拾背景！拍 1~2 张真实上手/在用原相机图（0 字 0 滤镜）'
    : '不用收拾背景！手部交互/现场拿瓶拍 1~2 张原图（不露脸，0 字 0 滤镜）';
  const voicePrompts = [
    '刚打开/上手第一感受和气味质地？',
    '有什么真实小缺点或劝退谁？',
  ];
  const oneScreenText = sliceChars(
    `不用收拾背景！原相机 0 字拍 1~2 张上手图+${voiceAction}：肤感与小槽点`,
    0,
    80
  );
  return { photoAction, voicePrompts, oneScreenText };
}

export function routeProductionSpec({
  topic = null,
  creator = null,
  org = null,
  contentFormat = 'image_post',
  anchorLevelOverride = '',
  geneCardIdOverride = '',
} = {}) {
  const skincare = isSkincareContext(creator, org);
  const domain = skincare ? 'skincare' : 'general';
  const isAd = Boolean(topic?.isAd);
  const b = creator?.onboardingProfile?.boundaries || {};
  const canShowFace = b.canShowFace === true;
  const canRecordVoice = b.canRecordVoice !== false;

  const baseCard =
    (geneCardIdOverride ? getGeneCardById(geneCardIdOverride) : null) ||
    resolveGeneCardForCreator(creator, {
      fallbackPrototype: contentFormat === 'video_script' ? 'P-E' : 'P-B',
    });

  const prototype =
    geneCardIdOverride || (baseCard && !baseCard.isPrototype)
      ? baseCard.prototype
      : inferPrototypeFromTopic({ topic, contentFormat, geneCard: baseCard });

  const protoMeta = PROTOTYPE_META[prototype] || PROTOTYPE_META['P-B'];
  const validOverride = ['L0', 'L1', 'L2', 'L3'].includes(anchorLevelOverride)
    ? anchorLevelOverride
    : '';
  const anchorLevel =
    validOverride ||
    (contentFormat === 'video_script' ? 'L3' : baseCard?.defaultAnchorLevel || protoMeta.defaultAnchorLevel);

  const requireImage = anchorLevel === 'L1' || anchorLevel === 'L2';
  const minImages = anchorLevel === 'L2' ? 3 : anchorLevel === 'L1' ? 1 : 0;
  const maxImages = anchorLevel === 'L2' ? 6 : anchorLevel === 'L1' ? 2 : 0;

  const creatorTaskCard = buildCompactTaskCard({
    anchorLevel,
    topic,
    canShowFace,
    canRecordVoice,
    isAd,
  });

  const raw = {
    prototype,
    prototypeName: protoMeta.name,
    anchorLevel,
    anchorLabel: ANCHOR_LABELS[anchorLevel],
    visualTrack:
      contentFormat === 'video_script'
        ? 'video_frame'
        : baseCard?.visualTrack || protoMeta.defaultVisualTrack,
    cardTemplateId: baseCard?.cardTemplateId || 'ios_memo_grey',
    zeroTextOnRawPhotos: true,
    targetImageCount:
      anchorLevel === 'L0' && baseCard?.targetImageCount === 0
        ? 4
        : baseCard?.targetImageCount ?? (anchorLevel === 'L2' ? 6 : 4),
    bodyMode: contentFormat === 'video_script' ? 'zero_body' : baseCard?.bodyMode || 'full',
    hashtagCount: baseCard?.hashtagCount || 8,
    domain,
    geneCardId: baseCard?.id || 'gc_proto_pb',
    geneCardName: baseCard?.name || protoMeta.name,
    requireImage,
    minImages,
    maxImages,
    requireTextOrVoice: true,
    creatorTaskCard,
    pseudoAnchorWarnings: detectPseudoAnchors(creatorTaskCard.oneScreenText),
    isAd,
    routedAt: new Date().toISOString(),
  };

  return ProductionSpecSchema.parse(raw);
}
