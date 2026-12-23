import { callChatCompletion, extractJsonObject } from './llmService.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import { sliceChars } from '../utils/ids.mjs';

export const ACCOUNT_PLAN_FIELD_LABELS = {
  positioningTitle: '账号一句话定位',
  matrixRole: '矩阵角色分工',
  whatWeBuild: '未来账号形态（做成什么样）',
  visualFormat: '出镜与画面形式',
  contentPillars: '三大内容栏目配比',
  whyThisDirection: '方向逻辑（为什么要做成这样）',
  'orgBrandCard.honorTitle': '机构荣誉主头衔',
  'orgBrandCard.roleBadge': '机构角色子徽章',
  'orgBrandCard.incentiveRule': '机构团队激励说明',
  'growthAndIncomeHope.day30Target': '30 天粉丝目标',
  'growthAndIncomeHope.day90Target': '90 天粉丝目标',
  'growthAndIncomeHope.monthlyIncomeRange': '预估月收入',
  'growthAndIncomeHope.incomeBreakdown': '收入构成说明',
  'starterKit.suggestedNicknames': '推荐昵称',
  'starterKit.avatarDirection': '头像拍摄方向',
  'starterKit.bioLines': '四行简介',
  dailyCollaborationGuide: '每天 3 分钟配合方式',
  currentDiagnosisSummary: '现状诊断摘要',
};

function normPlanStr(val) {
  return typeof val === 'string' ? val.trim() : '';
}

function normPlanStrArr(val) {
  return Array.isArray(val)
    ? val.map((item) => String(item ?? '').trim()).filter(Boolean)
    : [];
}

function normPlanPillars(val) {
  return Array.isArray(val)
    ? val
        .filter((p) => p && typeof p === 'object')
        .map((p) => ({
          ratio: normPlanStr(p.ratio),
          title: normPlanStr(p.title),
          example: normPlanStr(p.example),
        }))
        .filter((p) => p.ratio || p.title || p.example)
    : [];
}

function isEmptyPlanValue(val) {
  return (
    val === undefined ||
    val === null ||
    val === '' ||
    (Array.isArray(val) && val.length === 0)
  );
}

export function extractAccountPlanSnapshot(plan) {
  const src = plan && typeof plan === 'object' ? plan : {};
  const snap = {};
  if (src.positioningTitle !== undefined) snap.positioningTitle = normPlanStr(src.positioningTitle);
  if (src.matrixRole !== undefined) snap.matrixRole = normPlanStr(src.matrixRole);
  if (src.whatWeBuild !== undefined) snap.whatWeBuild = normPlanStr(src.whatWeBuild);
  if (src.visualFormat !== undefined) snap.visualFormat = normPlanStr(src.visualFormat);
  if (src.contentPillars !== undefined) snap.contentPillars = normPlanPillars(src.contentPillars);
  if (src.whyThisDirection !== undefined) snap.whyThisDirection = normPlanStr(src.whyThisDirection);
  if (src.orgBrandCard && typeof src.orgBrandCard === 'object') {
    if (src.orgBrandCard.honorTitle !== undefined) {
      snap['orgBrandCard.honorTitle'] = normPlanStr(src.orgBrandCard.honorTitle);
    }
    if (src.orgBrandCard.roleBadge !== undefined) {
      snap['orgBrandCard.roleBadge'] = normPlanStr(src.orgBrandCard.roleBadge);
    }
    if (src.orgBrandCard.incentiveRule !== undefined) {
      snap['orgBrandCard.incentiveRule'] = normPlanStr(src.orgBrandCard.incentiveRule);
    }
  }
  if (src.growthAndIncomeHope && typeof src.growthAndIncomeHope === 'object') {
    if (src.growthAndIncomeHope.day30Target !== undefined) {
      snap['growthAndIncomeHope.day30Target'] = normPlanStr(src.growthAndIncomeHope.day30Target);
    }
    if (src.growthAndIncomeHope.day90Target !== undefined) {
      snap['growthAndIncomeHope.day90Target'] = normPlanStr(src.growthAndIncomeHope.day90Target);
    }
    if (src.growthAndIncomeHope.monthlyIncomeRange !== undefined) {
      snap['growthAndIncomeHope.monthlyIncomeRange'] = normPlanStr(
        src.growthAndIncomeHope.monthlyIncomeRange
      );
    }
    if (src.growthAndIncomeHope.incomeBreakdown !== undefined) {
      snap['growthAndIncomeHope.incomeBreakdown'] = normPlanStr(
        src.growthAndIncomeHope.incomeBreakdown
      );
    }
  }
  if (src.starterKit && typeof src.starterKit === 'object') {
    if (src.starterKit.suggestedNicknames !== undefined) {
      snap['starterKit.suggestedNicknames'] = normPlanStrArr(src.starterKit.suggestedNicknames);
    }
    if (src.starterKit.avatarDirection !== undefined) {
      snap['starterKit.avatarDirection'] = normPlanStr(src.starterKit.avatarDirection);
    }
    if (src.starterKit.bioLines !== undefined) {
      snap['starterKit.bioLines'] = normPlanStrArr(src.starterKit.bioLines);
    }
  }
  if (src.dailyCollaborationGuide !== undefined) {
    snap.dailyCollaborationGuide = normPlanStrArr(src.dailyCollaborationGuide);
  }
  if (src.currentDiagnosisSummary !== undefined) {
    snap.currentDiagnosisSummary = normPlanStr(src.currentDiagnosisSummary);
  }
  return snap;
}

export function computeAccountPlanRevisions({
  prevPlan,
  nextPlan,
  aiOriginalSnapshot = null,
  editedBy = '运营专家',
  editedAt = getBeijingNow().label,
  planVersion = 1,
}) {
  const prevSnap = extractAccountPlanSnapshot(prevPlan);
  const nextSnap = extractAccountPlanSnapshot(nextPlan);
  const origSnap =
    aiOriginalSnapshot && typeof aiOriginalSnapshot === 'object' ? aiOriginalSnapshot : prevSnap;
  const revisions = [];
  let idx = 0;
  for (const [fieldKey, fieldLabel] of Object.entries(ACCOUNT_PLAN_FIELD_LABELS)) {
    if (nextSnap[fieldKey] === undefined) continue;
    const prevVal = prevSnap[fieldKey];
    const nextVal = nextSnap[fieldKey];
    if (isEmptyPlanValue(prevVal) && isEmptyPlanValue(nextVal)) continue;
    if (JSON.stringify(prevVal ?? null) === JSON.stringify(nextVal ?? null)) continue;
    revisions.push({
      id: `rev-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      planVersion: Number(planVersion || nextPlan?.planVersion || 1),
      fieldKey,
      fieldLabel,
      aiOriginalValue:
        origSnap[fieldKey] !== undefined ? origSnap[fieldKey] : (prevVal ?? null),
      previousValue: prevVal ?? null,
      revisedValue: nextVal,
      editedBy,
      editedAt,
      source: 'human_edit',
    });
    idx += 1;
  }
  return revisions;
}

export const OCCUPATION_CATEGORIES = [
  '美业/护肤/健康',
  '穿搭/零售/线下门店',
  '白领/金融/互联网',
  '教育/咨询/专业服务',
  '餐饮/烘焙/生活服务',
  '自由职业/创业/居家',
  '其他行业',
];

export const STRENGTH_OPTIONS = [
  '长得好看 / 上镜颜值在线',
  '身材好 / 审美在线会穿搭',
  '嘴皮子溜 / 声音好听能唠',
  '本职工作有专业干货经验',
  '很会挑东西 / 爱研究避坑省钱',
  '生活巧手（做饭/收纳/布置审美）',
  '暂时说不上来（交给平台挖掘包装）',
];

const MATRIX_ROLES = [
  {
    key: 'expert_breakdown',
    label: '一线专业拆解主理人',
    angle: '站在本职专业一线视角，用大白话拆解行业真相与选型标准',
  },
  {
    key: 'pitfall_buyer',
    label: '真实案例与避坑买手',
    angle: '聚焦帮粉丝省钱避坑、拆解常见误区与真实对比测评',
  },
  {
    key: 'minimal_checklist',
    label: '极简干货清单派',
    angle: '把复杂决策压成 3 步清单与直接抄作业方案，主打高收藏',
  },
  {
    key: 'lifestyle_companion',
    label: '生活场景种草陪伴号',
    angle: '用真实日常切片与随手好物体验建立高信任陪伴感',
  },
  {
    key: 'qa_advisor',
    label: '高频痛点快问快答号',
    angle: '专答评论区和私信高频困惑，主打高互动与高意向咨询转化',
  },
];

const ORG_ROLE_BADGES = {
  expert_breakdown: '首席产品翻译官',
  pitfall_buyer: '挑剔选品体验官',
  minimal_checklist: '极简清单策展官',
  lifestyle_companion: '灵感生活主理人',
  qa_advisor: '品牌领航种草官',
};

const CATEGORY_PLAYBOOKS = {
  '美业/护肤/健康': {
    shortTopic: '精简变美与避坑',
    day30Target: '1,200 ~ 3,000 精准变美粉（冲破千粉蒲公英门槛）',
    day90Target: '6,000 ~ 18,000+ 高意向活粉',
    monthlyIncomeRange: '¥4,000 ~ ¥15,000+ / 月',
    singlePostRef: '千粉单篇参考 ¥400~1,500',
    incomeBreakdown: '蒲公英护肤/美业报备商单（¥400~1,500/篇）+ 垂类好物带货佣金 + 本职私信问诊/到店高客单转化',
    pillars: [
      { ratio: '50%', title: '行业大实话避坑测评', example: '同样预算别乱买：一线从业者教你一眼挑对不踩雷' },
      { ratio: '30%', title: '极简照抄清单', example: '换季/熬夜状态不稳，只留这2步反而稳太多' },
      { ratio: '20%', title: '真实日常与答疑清单', example: '被问最多的3个护理误区，今天一次讲透' },
    ],
    whyHook: '美业/护肤/健康是小红书搜索与高客单咨询最强赛道，真实一线从业者的「不吹不黑大实话」比精修广告转化率高 3 倍以上。',
    bioTag: '一线实话派｜只分享自己真用真验证的方法',
  },
  '穿搭/零售/线下门店': {
    shortTopic: '选品穿搭与高性价比种草',
    day30Target: '1,500 ~ 3,500 精准审美粉（快速开橱窗+蒲公英）',
    day90Target: '8,000 ~ 20,000+ 高粘性穿搭粉',
    monthlyIncomeRange: '¥3,500 ~ ¥12,000+ / 月',
    singlePostRef: '千粉单篇参考 ¥350~1,200',
    incomeBreakdown: '服饰/配饰蒲公英商单（¥350~1,200/篇）+ 小红书买手橱窗带货分佣 + 门店/私域复购转化',
    pillars: [
      { ratio: '50%', title: '真实选款与避坑对比', example: '同样200块怎么穿出高级感？3个版型细节一眼看穿' },
      { ratio: '30%', title: '一衣多穿/高频场景公式', example: '通勤/周末直接抄作业的3套显瘦搭配' },
      { ratio: '20%', title: '私藏好物与日常上新实拍', example: '今天手边最满意的3件高复用单品开箱' },
    ],
    whyHook: '穿搭与零售在小红书具备天然视觉种草优势，结合选品避坑视角既能吃满自然流量，又便于后期接商单、橱窗带货或门店引流。',
    bioTag: '审美在线｜帮你用更少预算挑对高频好物',
  },
  '白领/金融/互联网': {
    shortTopic: '职场效率与理性消费避坑',
    day30Target: '1,000 ~ 2,200 高净值职场粉（解锁千粉商业化）',
    day90Target: '5,000 ~ 12,000+ 精准高消费力粉丝',
    monthlyIncomeRange: '¥3,500 ~ ¥12,000+ / 月',
    singlePostRef: '千粉单篇参考 ¥500~1,800',
    incomeBreakdown: '数码/效率工具/理财教育高溢价商单（¥500~1,800/篇）+ 职场咨询/资料包变现',
    pillars: [
      { ratio: '50%', title: '本职专业干货白话拆解', example: '普通人最容易踩的3个信息差，5分钟讲明白' },
      { ratio: '30%', title: '高效工具与工作生活好物', example: '让我每天少加班1小时的桌面/效率实测清单' },
      { ratio: '20%', title: '职场真实复盘与成长问答', example: '工作5年才想通的几条反常识省心经验' },
    ],
    whyHook: '一二线职场人群在小红书消费力与付费意愿极高，「专业背景 + 理性克制大白话」极易沉淀高净值粉丝，适配知识咨询与品质商单。',
    bioTag: '理性实干派｜把复杂专业拆成普通人能用的清单',
  },
  '教育/咨询/专业服务': {
    shortTopic: '专业避坑与实操方法论',
    day30Target: '800 ~ 2,000 高意向咨询粉（垂类变现不靠大泛粉）',
    day90Target: '4,000 ~ 10,000+ 强信任精准粉丝',
    monthlyIncomeRange: '¥5,000 ~ ¥18,000+ / 月',
    singlePostRef: '千粉单篇参考 ¥500~1,800',
    incomeBreakdown: '高客单 1v1 专业咨询/课程私信获客 + 行业垂直品牌合作商单',
    pillars: [
      { ratio: '50%', title: '高频困惑一图讲透', example: '90%新手一开始就走偏：这3步顺序千万别搞反' },
      { ratio: '30%', title: '真实案例复盘与拆解', example: '帮客户/学员避开大坑的真实调整记录' },
      { ratio: '20%', title: '免费工具清单与评论答疑', example: '评论区问爆的问题，直接给你可套用的模板' },
    ],
    whyHook: '教育与专业服务的核心壁垒是信任感，持续用大白话解决具体小问题，能直接吸引高意向客户主动私信咨询，单客价值高。',
    bioTag: '拆解真实案例｜陪你少走弯路、直接拿结果',
  },
  '餐饮/烘焙/生活服务': {
    shortTopic: '真实风味与生活灵感实拍',
    day30Target: '1,200 ~ 3,000 爱吃爱生活粉丝（高赞藏易出小爆款）',
    day90Target: '6,000 ~ 16,000+ 高互动活粉',
    monthlyIncomeRange: '¥2,800 ~ ¥9,500+ / 月',
    singlePostRef: '千粉单篇参考 ¥300~1,000',
    incomeBreakdown: '食品/厨具/咖啡茶饮蒲公英商单（¥300~1,000/篇）+ 同城探店/好物橱窗带货',
    pillars: [
      { ratio: '50%', title: '一线配方/选材大实话', example: '为什么你在家总做不出同款口感？差在这1个细节' },
      { ratio: '30%', title: '高颜值日常出片与探寻', example: '自然光随手拍出的治愈系日常角落与做法' },
      { ratio: '20%', title: '省钱避雷与工具好物分享', example: '实测用了一年的高频顺手器具，哪些真的值' },
    ],
    whyHook: '美食与生活服务天然高点赞高收藏，叠加一线从业者「省心小秘诀 + 选材避坑」，既能稳拿泛流量，又能撬动本地同城与好物带货。',
    bioTag: '把专业手艺变简单｜分享治愈又实用的日常',
  },
  '自由职业/创业/居家': {
    shortTopic: '居家美学与高性价比生活',
    day30Target: '1,000 ~ 2,500 居家种草粉（快速解锁千粉接单）',
    day90Target: '5,000 ~ 15,000+ 精准家居消费粉',
    monthlyIncomeRange: '¥3,000 ~ ¥10,000+ / 月',
    singlePostRef: '千粉单篇参考 ¥350~1,200',
    incomeBreakdown: '家居/收纳/小家电蒲公英报备商单（¥350~1,200/篇）+ 好物买手分佣',
    pillars: [
      { ratio: '50%', title: '高幸福感居家好物与避坑', example: '入住/居家后真香vs闲置清单，大实话不踩雷' },
      { ratio: '30%', title: '轻创业/一人生活节奏实录', example: '不内耗的日常安排：我是怎么保持稳定状态的' },
      { ratio: '20%', title: '低成本布置与省钱巧思', example: '花小钱提升生活质感的3个桌面/收纳细节' },
    ],
    whyHook: '居家与自由生活类内容在小红书长尾搜索极强，不需要刻意摆拍或复杂场景，日常手边真实物件就是源源不断的素材库。',
    bioTag: '认真过好每一天｜真实自用好物与松弛生活记录',
  },
  其他行业: {
    shortTopic: '一线真实经验与好物避坑',
    day30Target: '1,000 ~ 2,200 细分垂类粉（抢占蓝海搜索词）',
    day90Target: '4,500 ~ 12,000+ 高粘性精准粉',
    monthlyIncomeRange: '¥2,500 ~ ¥8,500+ / 月',
    singlePostRef: '千粉单篇参考 ¥300~1,000',
    incomeBreakdown: '垂类蒲公英商单（¥300~1,000/篇）+ 买手种草佣金 + 行业信息差咨询变现',
    pillars: [
      { ratio: '50%', title: '本行外人不知道的避坑实话', example: '从业多年说句大实话：这件事千万别只看表面' },
      { ratio: '30%', title: '日常高频实用清单', example: '省钱又省心的3个亲测小技巧，建议直接收藏' },
      { ratio: '20%', title: '真实日常切片与互动问答', example: '今天手边最顺手的一样东西+回答大家常见疑问' },
    ],
    whyHook: '小众细分职业在小红书反而竞争极小、信息差极强，用接地气的大白话把外行看不懂的门道讲清楚，极易快速起号破圈。',
    bioTag: '说人话的行业内行｜分享真实避坑与日常好物',
  },
};

function pickMatrixRole(entryType, siblingCreators = []) {
  if (entryType !== 'org') {
    return MATRIX_ROLES[0];
  }
  const usedRoles = new Set(
    (siblingCreators || [])
      .map((c) => String(c?.accountPlan?.matrixRole || '').trim())
      .filter(Boolean)
  );
  for (const role of MATRIX_ROLES) {
    if (!usedRoles.has(role.label)) return role;
  }
  return MATRIX_ROLES[(siblingCreators?.length || 0) % MATRIX_ROLES.length];
}

function buildVisualFormat(boundaries, strengths = []) {
  const canFace = Boolean(boundaries?.canShowFace);
  const canVoice = Boolean(boundaries?.canRecordVoice);
  const canWorkplace = Boolean(boundaries?.canShootWorkplace);

  const facePart = canFace
    ? strengths.some((s) => s.includes('颜值') || s.includes('穿搭'))
      ? '可自然真人出镜（半身/对镜/生活感近景，放大外形亲和力）'
      : '适度真人出镜结合实拍近景（无需浓妆摆拍，保持自然活人感）'
    : '全程无需露脸出镜（仅拍手部动作、桌面局部、第一视角物品实拍 + 大字干货图卡）';

  const scenePart = canWorkplace
    ? '可融入真实工位/门店/专业工具现场，大幅增强行家可信度'
    : '完全在居家桌面/窗边自然光下拍摄，不涉及任何工作单位或门店信息';

  const voicePart = canVoice
    ? '素材提交可语音口述 15 秒原声，后台自动提炼成你的口吻文案'
    : '全程无需录语音出声，每次只需拍图 + 打字写 1~2 句大白话感受即可';

  return `${facePart}；${scenePart}；${voicePart}。`;
}

function buildDailyCollaborationGuide(boundaries, job) {
  const canFace = Boolean(boundaries?.canShowFace);
  const canVoice = Boolean(boundaries?.canRecordVoice);
  const canWorkplace = Boolean(boundaries?.canShootWorkplace);

  return [
    canFace
      ? `每天打开小程序完成第 1 道专属微任务（约 3 分钟）：按提示用手机原相机随手拍 1~2 张自然实拍图${canWorkplace ? '（支持工作现场或日常好物）' : '（纯居家/日常桌面即可）'}。`
      : `全程严格遵守你的「不露脸底线」：每天只需用原相机拍手边物品、局部特写或${canWorkplace ? '工作台一角' : '居家桌面'}，绝不要求露脸自拍。`,
    canVoice
      ? `顺手按住说话聊 10 秒或打字写 1~2 句你作为「${job || '一线行家'}」的真实感受，不需要自己想标题、写长文或排版。`
      : `严格遵守你的「不出声底线」：提交任务时只需打字写 1~2 句最真实的大白话感受（无需录音），剩下的成稿、标题、配图全部由 ShowMe 完成。`,
    '后台审核打磨成完整 4 图小红书笔记后，会在个人微信第一时间提醒你，打开「今日笔记」两步存图+复制即可直接发小红书。',
  ];
}

const STRENGTH_SHORT_LABELS = {
  '长得好看 / 上镜颜值在线': '镜头亲和力在线',
  '身材好 / 审美在线会穿搭': '审美穿搭在线',
  '嘴皮子溜 / 声音好听能唠': '口语表达感染力',
  '本职工作有专业干货经验': '一线专业硬干货',
  '很会挑东西 / 爱研究避坑省钱': '选品避坑真行家',
  '生活巧手（做饭/收纳/布置审美）': '生活巧思高审美',
};

function formatCleanName(rawName) {
  const clean = String(rawName || '')
    .replace(/\s+/g, '')
    .replace(/^@/, '')
    .trim();
  if (!clean) return '小满';
  return [...clean].length <= 6 ? clean : sliceChars(clean, 0, 6);
}

function formatCleanJob(rawJob) {
  const base = String(rawJob || '')
    .split(/[·|｜/]/)[0]
    .replace(/\s+/g, '')
    .trim();
  if (!base) return '一线主理人';
  if ([...base].length <= 8) return base;
  const withoutLead = base.replace(/^(独立|资深|高级|首席|全职|兼职|自由)/, '');
  if (withoutLead && [...withoutLead].length >= 3 && [...withoutLead].length <= 9) {
    return withoutLead;
  }
  const withoutTail = (withoutLead || base).replace(/(主理人|创始人|工作室|负责人|博主|达人)$/, '');
  if (withoutTail && [...withoutTail].length >= 2) return withoutTail;
  return base;
}

function formatShortJobTag(cleanJob) {
  if ([...cleanJob].length <= 5) return cleanJob;
  const trimmed = cleanJob
    .replace(/^(独立|资深|高级|首席|门店|一线)/, '')
    .replace(/(主理人|创始人|工作室|负责人|顾问|管理师|师|博主|达人)$/, '');
  if (trimmed && [...trimmed].length >= 2 && [...trimmed].length <= 6) return trimmed;
  return cleanJob;
}

function formatStrengthShort(rawStrength) {
  if (!rawStrength) return '真实大实话';
  const exact = STRENGTH_SHORT_LABELS[rawStrength];
  if (exact) return exact;
  const head = String(rawStrength).split(/[（(/]/)[0].trim();
  return head || '真实大实话';
}

function buildStarterKit({ name, job, category, boundaries, positioningTitle }) {
  const displayName = formatCleanName(name);
  const cleanJob = formatCleanJob(job);
  const shortJobTag = formatShortJobTag(cleanJob);
  const playbook = CATEGORY_PLAYBOOKS[category] || CATEGORY_PLAYBOOKS['其他行业'];
  const canFace = Boolean(boundaries?.canShowFace);
  const shortTopicWord = String(playbook.shortTopic || '日常实测').split('与')[0].trim();

  const suggestedNicknames = [
    `${displayName}的${shortJobTag}笔记`,
    `${displayName}说实话`,
    `${displayName}·${shortJobTag}避坑记`,
  ];

  const avatarDirection = canFace
    ? '自然光半身生活照或清晰微笑近景（背景干净明亮，不要用证件照或过度磨皮网图）'
    : '干净治愈的第一视角手部/桌面特写照，或高质感极简手绘头像（一眼体现高级审美，无需露脸）';

  const bioLines = [
    `我是${displayName}，一名一线${cleanJob}`,
    playbook.bioTag,
    `专注分享：${shortJobTag}真实经验｜${shortTopicWord}`,
    '每篇都是亲测大实话｜有相关问题直接评论区问我',
  ];

  return {
    suggestedNicknames,
    avatarDirection,
    bioLines,
  };
}

export async function generateAccountPositioningPlan({
  creator,
  org,
  siblingCreators = [],
  llmConfig,
  knowledgeBase = null,
  revisionHint = '',
}) {
  const now = getBeijingNow().label;
  const profile = creator?.onboardingProfile || {};
  const category = profile.occupationCategory || '其他行业';
  const job = String(profile.occupationDetail || creator?.roleTitle || '内容创作者').trim();
  const strengths = Array.isArray(profile.strengths) ? profile.strengths : [];
  const boundaries = {
    canShowFace: Boolean(profile.boundaries?.canShowFace),
    canRecordVoice: Boolean(profile.boundaries?.canRecordVoice ?? true),
    canShootWorkplace: Boolean(profile.boundaries?.canShootWorkplace),
  };

  const isOrgCreator =
    creator?.entryType === 'org' ||
    (creator?.accountType === 'org_member' &&
      Boolean(creator?.orgId) &&
      creator?.orgId !== 'org-individual');
  const playbook = CATEGORY_PLAYBOOKS[category] || CATEGORY_PLAYBOOKS['其他行业'];
  const matrixRoleObj = pickMatrixRole(isOrgCreator ? 'org' : 'individual', siblingCreators);
  const facePrefix = boundaries.canShowFace ? '真人活人感' : '不露脸原相机实拍';
  const hasStrengthHighlight = strengths.find((s) => !s.includes('暂时说不上来'));
  const strengthShort = formatStrengthShort(hasStrengthHighlight);
  const cleanJobLabel = formatCleanJob(job);

  const positioningTitle =
    isOrgCreator && org?.orgName
      ? `${facePrefix}｜${cleanJobLabel}·${matrixRoleObj.label}`
      : `${facePrefix}｜${cleanJobLabel}·${playbook.shortTopic}`;

  const whatWeBuild =
    isOrgCreator && org?.orgName
      ? `你在「${org.orgName}」矩阵里主打【${matrixRoleObj.label}】，深耕「${cleanJobLabel}」一线视角（${matrixRoleObj.angle}），与同机构伙伴错位互补，把你的「${strengthShort}」放大成高信任账号标签。`
      : `接下来我们把你打造成「${positioningTitle}」——把你干「${cleanJobLabel}」积攒的真实经验 + 「${strengthShort}」拧成一股绳，专发高收藏 4 图避坑干货，不端着、不拍硬广，精准收割愿意为专业买单的粉丝。`;

  const visualFormat = buildVisualFormat(boundaries, strengths);
  const contentPillars = playbook.pillars.map((p) => ({ ...p }));
  const whyThisDirection = [
    `1）吃透你的天然底牌：你本身干「${job}」（${category}），${
      hasStrengthHighlight ? `还自带「${hasStrengthHighlight}」的加分项，` : '自带外行演不出来的真实底色，'
    }不用硬凹高大上人设，发大实话就能赢过 80% 照抄脚本的营销号。`,
    `2）彻底踩在你的舒适区：${
      boundaries.canShowFace ? '真人自然出镜能把信任周期缩短一半；' : '全程走「不露脸手部/桌面原相机 + 高信息密度字卡」，已有成熟跑通的同款起号模板，零容貌焦虑也能稳步变现；'
    }${
      boundaries.canRecordVoice ? '素材 10 秒语音口述就行，零写稿负担。' : '全程只拍图 + 打 1 句字，绝不让你开口录音。'
    }`,
    `3）直指小红书最值钱的流量池：${playbook.whyHook}`,
  ].join('\n');

  const diagnosis = creator?.xhsDiagnosis || null;
  const currentDiagnosisSummary =
    diagnosis?.pastStyleSummary ||
    (creator?.hasXhsAccount
      ? '专属内容官已完成账号现状诊断：历史内容标签略散，按新定位集中优化简介和前 7 篇切口，就能更快拉起精准流量。'
      : `全新账号反而是优势！没有杂乱的历史标签包袱，直接按专属内容官给出的「${job}」定位和开号四件套起步，冷启动效率更高。`);

  const oldAccountSection = creator?.hasXhsAccount
    ? {
        pastStyleSummary: currentDiagnosisSummary,
        weaknesses:
          Array.isArray(diagnosis?.weaknesses) && diagnosis.weaknesses.length > 0
            ? diagnosis.weaknesses
            : ['历史内容聚焦度偏散，访客难以一眼记住你的核心标签', '标题与首图缺少搜索痛点词，自然推荐受限'],
        improvementSuggestions:
          Array.isArray(diagnosis?.improvementSuggestions) && diagnosis.improvementSuggestions.length > 0
            ? diagnosis.improvementSuggestions
            : ['升级简介 4 行结构，明确你的职业背书与关注价值', '连续 14 天按 3 大栏目稳定发 4 图干货，重新拉正账号人群标签'],
        accountDecisionLabel: diagnosis?.accountDecisionLabel || '保留老号，升级人设与选题聚焦度',
      }
    : null;

  const starterKit = buildStarterKit({
    name: creator?.name,
    job,
    category,
    boundaries,
    positioningTitle,
  });
  const dailyCollaborationGuide = buildDailyCollaborationGuide(boundaries, job);

  const growthAndIncomeHope = isOrgCreator
    ? null
    : {
        day30Target: playbook.day30Target,
        day90Target: playbook.day90Target,
        monthlyIncomeRange: playbook.monthlyIncomeRange,
        incomeBreakdown: playbook.incomeBreakdown,
      };

  const orgBrandCard = isOrgCreator
    ? {
        honorTitle: `${org?.orgName || '品牌'} · 领航种草官`,
        roleBadge: matrixRoleObj.label || ORG_ROLE_BADGES[matrixRoleObj.key] || '品牌领航种草官',
        dutyVision: `你代表「${org?.orgName || '团队'}」以一线「${cleanJobLabel}」视角在小红书真实发声：不用背硬广通稿，只需把好产品细节与专业经验讲成大家爱收藏的大实话，同时沉淀属于你自己的行业专业影响力名片。`,
        incentiveRule:
          String(org?.incentiveNote || '').trim() ||
          '每完成 1 次日常素材共创即累积团队内容积分，计入机构月度种草激励与标杆评选。',
      }
    : null;

  const highlightBullets = [
    {
      prefix: '破局切口：',
      highlight: `用「${cleanJobLabel}」一线大实话`,
      suffix: `替代泛日常流水账，3 秒锁定「${playbook.shortTopic}」精准人群`,
    },
    {
      prefix: '舒适区拍法：',
      highlight: boundaries.canShowFace ? '自然活人感生活近景' : '全程不露脸手部/桌面原相机',
      suffix: boundaries.canRecordVoice
        ? ' + 10 秒口述原声，零写稿负担'
        : ' + 1 句大白话打字，全程免录音',
    },
    {
      prefix: isOrgCreator ? '共创节奏：' : '攒素材节奏：',
      highlight: isOrgCreator ? '每天必做 1 题 3 分钟交素材' : '自由节奏做题攒小红书素材库',
      suffix: '，ShowMe 替你写 20 字标题与 4 图干货卡，发完 1 篇再解锁下 1 篇',
    },
  ];

  const timelineStages = isOrgCreator
    ? []
    : [
        {
          stageNo: '01',
          period: 'Day 1–14',
          title: '立人设打标签',
          desc: '按上方改装四件套换好昵称简介，稳定发出前 3~5 篇高收藏破冰笔记，让系统认准你的垂直领域标签',
          badgeText: '破冰冷启动',
        },
        {
          stageNo: '02',
          period: 'Day 15–45',
          title: '冲刺 1,000 精准粉',
          desc: '围绕 3 大固定栏目持续攒素材发笔记，跨过千粉门槛并正式点亮小红书蒲公英与买手橱窗权限',
          badgeText: '解锁商业化',
        },
        {
          stageNo: '03',
          period: '千粉后',
          title: '稳定商业合作',
          desc: '凭垂直信任感承接品牌报备合作、买手带货或本职高意向私信咨询，长期细水长流不透支口碑',
          badgeText: playbook.singlePostRef || '千粉单篇参考 ¥350~1,200',
        },
      ];

  const collaborationPact = {
    whatYouDoDaily: [
      boundaries.canShowFace
        ? `${isOrgCreator ? '每天必做 1 题（约 3 分钟）' : '有空就花 3 分钟攒素材'}：打开小程序按傻瓜式指令用原相机随手拍 1~2 张自然实拍图（${boundaries.canShootWorkplace ? '工作现场或手边好物都行' : '家里桌面随手拍就行'}）。`
        : `${isOrgCreator ? '每天必做 1 题（严守不露脸底线）' : '有空就花 3 分钟攒素材（严守不露脸底线）'}：拍 1~2 张手部动作、桌面局部或手边实物原图，绝不要求露脸自拍。`,
      boundaries.canRecordVoice
        ? '顺口按住说话聊 10 秒，或打字写 1 句你最真实的大白话感受——不用自己想选题、不用绞尽脑汁写正文。'
        : '直接打字写 1~2 句最真实的大白话感受（严守不出声底线，绝不要求录音），剩下的全丢给我们。',
    ],
    whatShowMeDoesForYou: [
      '运营团队 + AI 结合后台爆款知识库，替你定好最容易出流量的小红书选题与切口',
      '把你随口 1 句话写成网感爆款标题（严格卡 20 字）、去广告味活人正文与精准搜索话题',
      '替你排好 1:1 小红书首图与 4 图高收藏干货卡，直接达到可发布水准',
      '发完上一篇即自动从你的素材库排入下一篇，微信第一时间提醒你回来两步「存图 + 复制」发小红书',
    ],
  };

  const activeRevisionNote = String(revisionHint || creator?.accountPlan?.revisionRequestNote || '').trim();

  let plan = {
    planVersion: Number(creator?.accountPlan?.planVersion || 0) + 1,
    mode: creator?.hasXhsAccount ? 'existing_account' : 'new_account',
    status: 'draft',
    auntieHeader: isOrgCreator
      ? `${org?.orgName || '合作机构'} · 领航种草官共创身份卡`
      : '专属内容官 · 你的 2 屏起号视觉蓝图',
    currentDiagnosisSummary,
    matrixRole: isOrgCreator ? matrixRoleObj.label : '个人垂直IP',
    orgBrandCard,
    positioningTitle,
    whatWeBuild,
    visualFormat,
    contentPillars,
    highlightBullets,
    timelineStages,
    whyThisDirection,
    growthAndIncomeHope,
    collaborationPact,
    oldAccountSection,
    starterKit,
    expectedNickname:
      starterKit.suggestedNicknames[0] ||
      String(creator?.xhsHandle || '').replace(/^@/, '').trim() ||
      creator?.name ||
      '',
    expectedBio: (starterKit.bioLines || []).join('\n'),
    dailyCollaborationGuide,
    generatedAt: now,
    sentAt: '',
    confirmedAt: '',
    revisionRequestNote: activeRevisionNote,
    revisionRequestedAt: creator?.accountPlan?.revisionRequestedAt || '',
  };

  // Live LLM refinement (Primary OpenRouter/Gemini -> Auto-Fallback DeepSeek V4 Pro) — disabled by default (0 token)
  if (
    llmConfig?.enabled &&
    llmConfig?.enableBlueprintLlm &&
    (llmConfig?.geminiApiKey || llmConfig?.apiKey)
  ) {
    const siblingSummary = (siblingCreators || [])
      .filter((s) => s?.id !== creator?.id && s?.accountPlan?.positioningTitle)
      .map((s) => `${s.name}: ${s.accountPlan.matrixRole || ''} - ${s.accountPlan.positioningTitle}`)
      .join('；');

    const kbSop = String(knowledgeBase?.operatorSopText || '').trim().slice(0, 1400);
    const kbTemplates = Array.isArray(knowledgeBase?.viralTemplates)
      ? knowledgeBase.viralTemplates
          .filter((t) => t && t.enabled !== false)
          .slice(0, 6)
          .map((t) => `- ${t.name}（${t.applicableIndustries}）：钩子「${t.hookFormula}」`)
          .join('\n')
      : '';

    const raw = await callChatCompletion(llmConfig, {
      systemPrompt: isOrgCreator
        ? '你是小红书品牌矩阵首席内容策划。当前对象是【合作机构员工（品牌领航种草官）】，严禁提及任何个人接蒲公英广告/个人月入金额等背刺企业主的话术，也不要局限于门店提成；要突出代表品牌专业发声的荣誉职责感与个人行业名片价值。必须 100% 遵守博主拍摄底线（不露脸绝不建议露脸，不出声绝不建议录音，不拍工作现场绝不建议拍门店/工位）。严格只输出一个 JSON 对象（无 markdown），字段：currentDiagnosisSummary(string, 55-95字), positioningTitle(string, <=24字), whatWeBuild(string, 70-120字), whyThisDirection(string, 90-150字), contentPillars(3项数组, 每项含 ratio/title/example), starterKit({suggestedNicknames:3个字符串, avatarDirection:string, bioLines:4行字符串})。'
        : '你是「资深小红书内容运营顾问」。说话清晰、有网感、直击重点又克制真诚，严禁爹味、僵硬公文腔、夸张承诺或「老阿姨」等油腻口吻。必须 100% 遵守博主拍摄底线（不露脸绝不建议露脸，不出声绝不建议录音，不拍工作现场绝不建议拍门店/工位）。严格只输出一个 JSON 对象（无 markdown），字段：currentDiagnosisSummary(string, 65-110字现状客观复盘), positioningTitle(string, <=24字黄金新定位), whatWeBuild(string, 80-130字未来账号怎么做、内容往哪转), whyThisDirection(string, 110-180字为什么要做成这样), contentPillars(3项数组, 每项含 ratio/title/example), growthAndIncomeHope({day30Target:string, day90Target:string, monthlyIncomeRange:string, incomeBreakdown:string}), starterKit({suggestedNicknames:3个字符串, avatarDirection:string, bioLines:4行字符串})。',
      userPrompt: `【后台运营配置的起号知识库心法】
${kbSop || '坚持大实话、20字痛点标题、4图高收藏、前7篇不发硬广。'}
【已验证爆款题型库】
${kbTemplates || '内行避坑大实话 / 同预算对比选型 / 3步抄作业清单 / 高频自用有问必答'}

【当前博主画像】
博主：${creator?.name}，模式：${isOrgCreator ? `合作机构员工（${org?.orgName || ''}，矩阵角色：${matrixRoleObj.label}，荣誉头衔：${orgBrandCard?.honorTitle}）` : '普通个人博主'}
职业：${category} - ${job}
亮点：${strengths.join('、') || '暂无'}
不可逾越底线：露脸=${boundaries.canShowFace ? '可以' : '严禁露脸'}，出声=${boundaries.canRecordVoice ? '可以' : '严禁录音'}，拍工作现场=${boundaries.canShootWorkplace ? '可以' : '仅拍居家桌面'}
有无老号：${creator?.hasXhsAccount ? `有老号（抓取诊断：${diagnosis?.pastStyleSummary || '待抓取'}；卡点：${(diagnosis?.weaknesses || []).join('；')}）` : '0起号新号（白纸起步）'}
${siblingSummary ? `同机构已有同事定位（必须差异化）：${siblingSummary}` : ''}
${activeRevisionNote ? `【博主刚提出的微调诉求，务必重点采纳并体现在新方案里】：${activeRevisionNote}` : ''}`,
      temperature: 0.65,
      timeoutMs: 85_000,
      primaryTimeoutMs: 45_000,
      fallbackTimeoutMs: 30_000,
      fastFallbackTimeoutMs: 25_000,
    });

    const parsed = extractJsonObject(raw);
    if (parsed && typeof parsed === 'object') {
      if (typeof parsed.currentDiagnosisSummary === 'string' && parsed.currentDiagnosisSummary.trim()) {
        plan.currentDiagnosisSummary = parsed.currentDiagnosisSummary.trim();
      }
      if (typeof parsed.positioningTitle === 'string' && parsed.positioningTitle.trim()) {
        plan.positioningTitle = sliceChars(parsed.positioningTitle.trim(), 0, 28);
      }
      if (typeof parsed.whatWeBuild === 'string' && parsed.whatWeBuild.trim()) {
        plan.whatWeBuild = parsed.whatWeBuild.trim();
      }
      if (typeof parsed.whyThisDirection === 'string' && parsed.whyThisDirection.trim()) {
        plan.whyThisDirection = parsed.whyThisDirection.trim();
      }
      if (Array.isArray(parsed.contentPillars) && parsed.contentPillars.length >= 2) {
        const cleanPillars = parsed.contentPillars
          .slice(0, 3)
          .map((p, idx) => ({
            ratio: String(p?.ratio || ['50%', '30%', '20%'][idx] || '30%').trim(),
            title: String(p?.title || '').trim(),
            example: String(p?.example || '').trim(),
          }))
          .filter((p) => p.title);
        if (cleanPillars.length >= 2) plan.contentPillars = cleanPillars;
      }
      if (!isOrgCreator && parsed.growthAndIncomeHope && typeof parsed.growthAndIncomeHope === 'object') {
        const gh = parsed.growthAndIncomeHope;
        plan.growthAndIncomeHope = {
          day30Target: String(gh.day30Target || plan.growthAndIncomeHope.day30Target).trim(),
          day90Target: String(gh.day90Target || plan.growthAndIncomeHope.day90Target).trim(),
          monthlyIncomeRange: String(
            gh.monthlyIncomeRange || plan.growthAndIncomeHope.monthlyIncomeRange
          ).trim(),
          incomeBreakdown: String(
            gh.incomeBreakdown || plan.growthAndIncomeHope.incomeBreakdown
          ).trim(),
        };
      }
      if (parsed.starterKit && typeof parsed.starterKit === 'object') {
        const sk = parsed.starterKit;
        if (Array.isArray(sk.suggestedNicknames) && sk.suggestedNicknames.length > 0) {
          plan.starterKit.suggestedNicknames = sk.suggestedNicknames
            .map((s) => String(s).trim())
            .filter(Boolean)
            .slice(0, 3);
        }
        if (typeof sk.avatarDirection === 'string' && sk.avatarDirection.trim()) {
          plan.starterKit.avatarDirection = sk.avatarDirection.trim();
        }
        if (Array.isArray(sk.bioLines) && sk.bioLines.length > 0) {
          plan.starterKit.bioLines = sk.bioLines
            .map((s) => String(s).trim())
            .filter(Boolean)
            .slice(0, 4);
        }
      }
      // Keep baseline synced with final starterKit
      plan.expectedNickname =
        plan.starterKit.suggestedNicknames[0] || plan.expectedNickname || '';
      plan.expectedBio = (plan.starterKit.bioLines || []).join('\n');
    }
  }

  if (isOrgCreator) {
    plan.growthAndIncomeHope = null;
  }

  plan.aiOriginalSnapshot = extractAccountPlanSnapshot(plan);
  plan.planRevisions = [];

  return plan;
}
