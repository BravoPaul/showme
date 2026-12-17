import { callChatCompletion, extractJsonObject } from './llmService.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import { sliceChars } from '../utils/ids.mjs';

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

const CATEGORY_PLAYBOOKS = {
  '美业/护肤/健康': {
    shortTopic: '精简变美与避坑',
    pillars: [
      { ratio: '50%', title: '行业大实话避坑测评', example: '同样预算别乱买：一线从业者教你一眼挑对不踩雷' },
      { ratio: '30%', title: '3步极简照抄方案', example: '换季/熬夜状态不稳，只留这2步反而稳太多' },
      { ratio: '20%', title: '真实日常与答疑清单', example: '被问最多的3个护理误区，今天一次讲透' },
    ],
    whyHook: '美业/护肤/健康是小红书搜索与高客单咨询最强赛道，真实一线从业者的「不吹不黑大实话」比精修广告转化率高 3 倍以上。',
    bioTag: '一线实话派｜只分享自己真用真验证的方法',
  },
  '穿搭/零售/线下门店': {
    shortTopic: '选品穿搭与高性价比种草',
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

function buildStarterKit({ name, job, category, boundaries, positioningTitle }) {
  const shortName = sliceChars(String(name || '阿野').replace(/\s+/g, ''), 0, 3) || '小满';
  const shortJob = sliceChars(String(job || '').replace(/\s+/g, ''), 0, 6) || '主理人';
  const playbook = CATEGORY_PLAYBOOKS[category] || CATEGORY_PLAYBOOKS['其他行业'];
  const canFace = Boolean(boundaries?.canShowFace);

  const suggestedNicknames = [
    `${shortName}的${shortJob}笔记`,
    `${shortName}说实话（${sliceChars(playbook.shortTopic, 0, 4)}）`,
    `${shortName}·${sliceChars(shortJob, 0, 4)}避坑日记`,
  ];

  const avatarDirection = canFace
    ? '自然光半身生活照或清晰微笑近景（背景干净明亮，不要用证件照或过度磨皮网图）'
    : '干净治愈的第一视角手部/桌面特写照，或高质感极简手绘头像（一眼体现高级审美，无需露脸）';

  const bioLines = [
    `我是${shortName}，一名一线${shortJob}`,
    playbook.bioTag,
    `专注分享：${sliceChars(positioningTitle || playbook.shortTopic, 0, 22)}`,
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

  const playbook = CATEGORY_PLAYBOOKS[category] || CATEGORY_PLAYBOOKS['其他行业'];
  const matrixRoleObj = pickMatrixRole(creator?.entryType || 'org', siblingCreators);
  const facePrefix = boundaries.canShowFace ? '真人活人感' : '不露脸原相机实拍';
  const hasStrengthHighlight = strengths.find((s) => !s.includes('暂时说不上来'));
  const strengthShort = hasStrengthHighlight
    ? sliceChars(hasStrengthHighlight.split(/[（(/]/)[0].trim(), 0, 8)
    : '真实大实话';

  const positioningTitle =
    creator?.entryType === 'org' && org?.orgName
      ? `${facePrefix}｜${job}·${matrixRoleObj.label}`
      : `${facePrefix}｜${job}的${playbook.shortTopic}号`;

  const whatWeBuild =
    creator?.entryType === 'org' && org?.orgName
      ? `我们将把你的账号打造成「${org.orgName}」矩阵中独一无二的【${matrixRoleObj.label}】——聚焦「${job}」一线视角，${matrixRoleObj.angle}，并与同机构其他同事形成清晰差异化，主打「${strengthShort}」的高信任真人图文账号。`
      : `我们将把你的账号打造成一个极具辨识度的「${positioningTitle}」——用真实「${job}」经验结合你的「${strengthShort}」优势，以高收藏 4 图干货 + 原相机实拍为主，不拍硬广、不端着，稳定沉淀精准高意向粉丝。`;

  const visualFormat = buildVisualFormat(boundaries, strengths);
  const contentPillars = playbook.pillars.map((p) => ({ ...p }));
  const whyThisDirection = [
    `1）放大你的现实优势：你本身从事「${job}」（${category}），${
      hasStrengthHighlight ? `同时具备「${hasStrengthHighlight}」的天然亮点，` : '自带真实生活与专业底色，'
    }完全不需要硬演别人的人设，持续产出毫无压力。`,
    `2）严格匹配你的底线：${
      boundaries.canShowFace ? '允许真人出镜能更快建立信任面孔；' : '采用「不露脸手部/桌面特写 + 高信息密度字卡」同样是小红书爆款主力形态，保护隐私且零出镜焦虑；'
    }${
      boundaries.canRecordVoice ? '支持 10 秒语音口述素材，每天 3 分钟即可搞定。' : '全程只需拍照 + 1 句打字，无需录音出声，完全贴合你的日常环境。'
    }`,
    `3）顺应小红书流量与变现逻辑：${playbook.whyHook}`,
  ].join('\n');

  const diagnosis = creator?.xhsDiagnosis || null;
  const oldAccountSection = creator?.hasXhsAccount
    ? {
        pastStyleSummary:
          diagnosis?.pastStyleSummary ||
          '系统已登记你的原有小红书账号，将在保留原有粉丝与权重基础上，按新定位集中优化主页与笔记结构。',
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

  let plan = {
    planVersion: Number(creator?.accountPlan?.planVersion || 0) + 1,
    mode: creator?.hasXhsAccount ? 'existing_account' : 'new_account',
    status: 'draft',
    matrixRole: creator?.entryType === 'org' ? matrixRoleObj.label : '个人垂直IP',
    positioningTitle,
    whatWeBuild,
    visualFormat,
    contentPillars,
    whyThisDirection,
    oldAccountSection,
    starterKit,
    dailyCollaborationGuide,
    generatedAt: now,
    sentAt: '',
    confirmedAt: '',
    revisionRequestNote: creator?.accountPlan?.revisionRequestNote || '',
    revisionRequestedAt: creator?.accountPlan?.revisionRequestedAt || '',
  };

  // Optional LLM refinement when enabled
  if (llmConfig?.enabled && llmConfig?.apiKey) {
    const siblingSummary = (siblingCreators || [])
      .filter((s) => s?.id !== creator?.id && s?.accountPlan?.positioningTitle)
      .map((s) => `${s.name}: ${s.accountPlan.matrixRole || ''} - ${s.accountPlan.positioningTitle}`)
      .join('；');

    const raw = await callChatCompletion(llmConfig, {
      systemPrompt:
        '你是 ShowMe 小红书账号孵化总监。请严格只输出一个 JSON 对象，用于定制博主的《账号定位与起号规划书》。必须 100% 尊重博主的拍摄底线（不露脸绝不建议露脸，不出声绝不建议录音，不拍工作现场绝不建议拍门店/工位）。JSON 字段：positioningTitle(string, <=22字), whatWeBuild(string, 70-120字), whyThisDirection(string, 120-200字), contentPillars(3项数组, 每项含 ratio/title/example), starterKit({suggestedNicknames:3个字符串, avatarDirection:string, bioLines:4行字符串})。',
      userPrompt: `博主：${creator?.name}，模式：${creator?.entryType === 'org' ? `机构员工（${org?.orgName || ''}，分配矩阵角色：${matrixRoleObj.label}）` : '个人博主'}
职业：${category} - ${job}
亮点：${strengths.join('、') || '暂无'}
硬底线：露脸=${boundaries.canShowFace ? '可' : '禁止'}，出声=${boundaries.canRecordVoice ? '可' : '禁止'}，拍工作现场=${boundaries.canShootWorkplace ? '可' : '禁止'}
有无老号：${creator?.hasXhsAccount ? `有老号（诊断：${diagnosis?.pastStyleSummary || '待抓取'}）` : '0起号新号'}
${siblingSummary ? `同机构已有同事定位（必须差异化，严禁撞车）：${siblingSummary}` : ''}
${plan.revisionRequestNote ? `博主最新微调诉求（务必重点采纳）：${plan.revisionRequestNote}` : ''}`,
      temperature: 0.5,
      timeoutMs: 25_000,
    });

    const parsed = extractJsonObject(raw);
    if (parsed && typeof parsed === 'object') {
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
    }
  }

  return plan;
}
