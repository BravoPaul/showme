import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getAccountProfilesSnapshotPath } from '../env.mjs';
import { getBeijingNow } from '../utils/time.mjs';

export const STAGE0_NATIVE_SKIN_TYPES = [
  'real_photo_minimal',
  'light_bottle_hero',
  'minimal_white_table',
  'single_image_short',
];

export const STAGE0_NATIVE_SKIN_SET = new Set(STAGE0_NATIVE_SKIN_TYPES);

export const STAGE0_SKIN_PRESETS = {
  real_photo_minimal: {
    nativeSkinType: 'real_photo_minimal',
    label: '纯实拍极简封面',
    defaultCoverMode: 'real_photo_zero_text',
    defaultFontFamily: 'none',
    defaultMaxCoverElements: 0,
  },
  light_bottle_hero: {
    nativeSkinType: 'light_bottle_hero',
    label: '浅底大瓶主视觉',
    defaultCoverMode: 'light_solid_large_bottles',
    defaultFontFamily: 'PingFang-SC-Semibold',
    defaultMaxCoverElements: 3,
  },
  minimal_white_table: {
    nativeSkinType: 'minimal_white_table',
    label: '极简白底表格清单',
    defaultCoverMode: 'minimal_white_table',
    defaultFontFamily: 'NotoSansSC-Medium',
    defaultMaxCoverElements: 3,
  },
  single_image_short: {
    nativeSkinType: 'single_image_short',
    label: '1图短帖轨',
    defaultCoverMode: 'single_image_short',
    defaultFontFamily: 'PingFang-SC-Medium',
    defaultMaxCoverElements: 1,
  },
};

export const ACCOUNT_TIER_TYPES = ['L1_REAL_OLD_ACCOUNT', 'L2_TEST_POOL'];

export const LEGACY_TRACK_ID_MAP = {
  seborrheic_rosacea: 'oily_acne',
  dry_antiaging: 'antiaging',
};

export function createDefaultTrackGroups() {
  return [
    {
      trackId: 'ingredient_nerd',
      name: '成分党',
      groupPublicKeywords: [],
      complianceProfile: 'skincare_ingredient_rational',
      status: 'active',
    },
    {
      trackId: 'oily_acne',
      name: '油痘肌',
      groupPublicKeywords: ['油痘肌护肤', '控油去闭口', '刷酸不翻车'],
      complianceProfile: 'skincare_active_acid',
      status: 'active',
    },
    {
      trackId: 'dry_skin',
      name: '干皮',
      groupPublicKeywords: ['干皮保湿面霜', '秋冬起皮卡粉', '以油养肤'],
      complianceProfile: 'skincare_dry_moisturize',
      status: 'active',
    },
    {
      trackId: 'antiaging',
      name: '抗衰',
      groupPublicKeywords: ['25岁初抗老', '早C晚A进阶', '淡纹紧致面霜'],
      complianceProfile: 'skincare_antiaging',
      status: 'active',
    },
    {
      trackId: 'luxury_skincare',
      name: '贵妇',
      groupPublicKeywords: ['贵妇面霜实测', '大牌抗老空瓶', '高端护肤避坑'],
      complianceProfile: 'skincare_luxury_review',
      status: 'active',
    },
    {
      trackId: 'fat_loss',
      name: '减脂',
      groupPublicKeywords: ['健康减脂期饮食', '掉秤不掉肌肉', '大基数减脂避坑'],
      complianceProfile: 'wellness_fat_loss',
      status: 'active',
    },
    {
      trackId: 'wellness_internal',
      name: '大健康内调',
      groupPublicKeywords: ['内调抗氧补剂', '鱼油怎么选不踩雷', '熬夜内调攻略'],
      complianceProfile: 'wellness_internal_supplement',
      status: 'reserved',
    },
  ];
}

export function cleanKeywordToken(raw) {
  return String(raw || '')
    .replace(/^#+/, '')
    .replace(/#+$/, '')
    .trim();
}

export function normalizeKeywordsExactList(raw, maxLen = 10) {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[,，、\n]+/)
      : [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const token = cleanKeywordToken(item);
    if (!token) continue;
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(token);
    if (out.length >= maxLen) break;
  }
  return out;
}

export function computeEffectiveKeywords(groupPublicKeywords = [], accountUniqueKeywords = []) {
  const seen = new Set();
  const merged = [];
  for (const raw of [...(groupPublicKeywords || []), ...(accountUniqueKeywords || [])]) {
    const token = cleanKeywordToken(raw);
    if (!token) continue;
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(token);
  }
  return merged;
}

export function buildDefaultLockedSkinsForTrack(trackId = 'oily_acne', benchmarks = []) {
  const b0 = benchmarks[0]?.handle || benchmarks[0]?.nickname || '@标杆博主';
  const b1 = benchmarks[1]?.handle || benchmarks[1]?.nickname || b0;
  const b2 = benchmarks[2]?.handle || benchmarks[2]?.nickname || b0;
  const cleanHandle = (h) => {
    const s = String(h || '').trim();
    if (!s) return '@标杆博主';
    return s.startsWith('@') ? s : `@${s}`;
  };
  return [
    {
      skinId: `skin_${trackId}_real_photo`,
      nativeSkinType: 'real_photo_minimal',
      name: '纯实拍极简封面',
      learnedFrom: cleanHandle(b0),
      coverMode: 'real_photo_zero_text',
      fontFamily: 'none',
      maxCoverElements: 0,
    },
    {
      skinId: `skin_${trackId}_bottle_hero`,
      nativeSkinType: 'light_bottle_hero',
      name: '浅底大瓶主视觉',
      learnedFrom: cleanHandle(b1),
      coverMode: 'light_solid_large_bottles',
      fontFamily: 'PingFang-SC-Semibold',
      maxCoverElements: 3,
    },
    {
      skinId: `skin_${trackId}_white_table`,
      nativeSkinType: 'minimal_white_table',
      name: '极简白底表格清单',
      learnedFrom: cleanHandle(b2),
      coverMode: 'minimal_white_table',
      fontFamily: 'NotoSansSC-Medium',
      maxCoverElements: 3,
    },
  ];
}

export function loadHermesBenchmarkProfilesIndex(profilesDir = '') {
  const dir =
    String(profilesDir || process.env.HERMES_BENCHMARK_PROFILES_DIR || '').trim() ||
    path.resolve(process.cwd(), '../hermes/config/benchmark-profiles');
  const byUid = new Map();
  if (!fs.existsSync(dir)) return byUid;
  try {
    for (const file of fs.readdirSync(dir).sort()) {
      if (!file.endsWith('.json')) continue;
      const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      if (raw && typeof raw === 'object' && raw.benchmarkXhsUserId && Array.isArray(raw.routes) && raw.routes.length > 0) {
        byUid.set(String(raw.benchmarkXhsUserId).trim(), raw);
      }
    }
  } catch {
    return new Map();
  }
  return byUid;
}

function findBenchmarkProfile(profileIndex, bm) {
  if (!profileIndex || profileIndex.size === 0 || !bm) return null;
  const uid = String(bm.xhsUserId || bm.xhs_user_id || '').trim();
  if (uid && profileIndex.has(uid)) return profileIndex.get(uid);
  const nick = String(bm.nickname || '').trim();
  const handle = String(bm.handle || '').replace(/^@/, '').trim();
  for (const p of profileIndex.values()) {
    if (nick && p.nickname === nick) return p;
    if (handle && (String(p.handle || '').replace(/^@/, '').trim() === handle || p.nickname === handle)) {
      return p;
    }
  }
  return null;
}

export function buildBenchmarkBoundLockedSkins(trackId = 'ingredient_nerd', benchmarks = [], profileIndex = new Map()) {
  if (!Array.isArray(benchmarks) || benchmarks.length === 0 || !profileIndex || profileIndex.size === 0) {
    return null;
  }
  const skins = [];
  for (const bm of benchmarks.slice(0, 3)) {
    const profile = findBenchmarkProfile(profileIndex, bm);
    if (!profile) {
      skins.push({
        skinId: `bm_${String(bm.xhsUserId || bm.xhs_user_id || bm.id || 'pending').slice(-8)}_pending`,
        nativeSkinType: 'minimal_white_table',
        name: `待学习模板：${bm.nickname || bm.handle || '对标号'}`,
        learnedFrom: String(bm.handle || `@${bm.nickname || '标杆博主'}`).trim(),
        coverMode: 'minimal_white_table',
        fontFamily: 'PingFang-SC-Medium',
        maxCoverElements: 3,
        benchmarkXhsUserId: String(bm.xhsUserId || bm.xhs_user_id || '').trim(),
        benchmarkNickname: String(bm.nickname || '').trim(),
        templateStatus: 'needs_learning',
      });
      continue;
    }
    const primary = [...profile.routes].sort((a, b) => (Number(b.weight) || 0) - (Number(a.weight) || 0))[0];
    const coarse = STAGE0_NATIVE_SKIN_SET.has(primary.coarseNativeSkinType)
      ? primary.coarseNativeSkinType
      : 'minimal_white_table';
    const preset = STAGE0_SKIN_PRESETS[coarse];
    skins.push({
      skinId: `bm_${String(profile.benchmarkXhsUserId).slice(-8)}_${primary.routeId}`,
      nativeSkinType: coarse,
      name: primary.label || preset.label,
      learnedFrom: String(profile.handle || `@${profile.nickname}`).trim(),
      coverMode: primary.coverSubVariant || preset.defaultCoverMode,
      fontFamily: preset.defaultFontFamily,
      maxCoverElements: preset.defaultMaxCoverElements,
      benchmarkXhsUserId: String(profile.benchmarkXhsUserId),
      benchmarkNickname: String(profile.nickname),
      benchmarkRouteId: String(primary.routeId),
      hermesTemplateId: String(primary.coverTemplateId),
      hermesSubVariant: String(primary.coverSubVariant),
      copyProfileId: `${profile.benchmarkXhsUserId}:${primary.routeId}`,
      templateStatus: 'ready',
    });
  }
  return skins.length > 0 ? skins : null;
}

export function normalizeLockedSkin(item, idx = 0) {
  if (!item || typeof item !== 'object') {
    return { error: '锁定皮肤项格式无效' };
  }
  const nativeSkinType = String(item.nativeSkinType || item.native_skin_type || '').trim();
  if (!STAGE0_NATIVE_SKIN_SET.has(nativeSkinType)) {
    return {
      error: `native_skin_type 仅允许 Stage 0 四类轻皮肤枚举（${STAGE0_NATIVE_SKIN_TYPES.join(' / ')}），收到: "${nativeSkinType}"`,
    };
  }
  const preset = STAGE0_SKIN_PRESETS[nativeSkinType];
  const skinId =
    String(item.skinId || item.skin_id || `skin_${nativeSkinType}_${idx + 1}`).trim() ||
    `skin_${nativeSkinType}_${idx + 1}`;
  const learnedFrom = String(item.learnedFrom || item.learned_from || '@标杆博主').trim();
  const coverMode = String(item.coverMode || item.cover_mode || preset.defaultCoverMode).trim();
  const fontFamily = String(item.fontFamily || item.font_family || preset.defaultFontFamily).trim();
  const rawMax = item.maxCoverElements ?? item.max_cover_elements ?? preset.defaultMaxCoverElements;
  const maxCoverElements = Math.max(
    0,
    Math.min(6, Number.isFinite(Number(rawMax)) ? Math.round(Number(rawMax)) : preset.defaultMaxCoverElements)
  );
  const name = String(item.name || preset.label).trim() || preset.label;
  const benchmarkXhsUserId = String(item.benchmarkXhsUserId || item.benchmark_xhs_user_id || '').trim();
  const benchmarkNickname = String(item.benchmarkNickname || item.benchmark_nickname || '').trim();
  const benchmarkRouteId = String(item.benchmarkRouteId || item.benchmark_route_id || '').trim();
  const hermesTemplateId = String(item.hermesTemplateId || item.hermes_template_id || '').trim();
  const hermesSubVariant = String(item.hermesSubVariant || item.hermes_sub_variant || '').trim();
  const copyProfileId = String(item.copyProfileId || item.copy_profile_id || '').trim();
  const rawStatus = String(item.templateStatus || item.template_status || '').trim();
  const templateStatus = rawStatus === 'ready' || rawStatus === 'needs_learning' ? rawStatus : '';
  return {
    skin: {
      skinId,
      nativeSkinType,
      name,
      learnedFrom,
      coverMode,
      fontFamily,
      maxCoverElements,
      ...(benchmarkXhsUserId ? { benchmarkXhsUserId } : {}),
      ...(benchmarkNickname ? { benchmarkNickname } : {}),
      ...(benchmarkRouteId ? { benchmarkRouteId } : {}),
      ...(hermesTemplateId ? { hermesTemplateId } : {}),
      ...(hermesSubVariant ? { hermesSubVariant } : {}),
      ...(copyProfileId ? { copyProfileId } : {}),
      ...(templateStatus ? { templateStatus } : {}),
    },
  };
}

export function normalizeLockedSkinsList(rawSkins) {
  if (!Array.isArray(rawSkins)) {
    return { error: 'locked_skins 必须为数组' };
  }
  if (rawSkins.length < 1 || rawSkins.length > 3) {
    return { error: 'locked_skins 数量需为 1–3 套' };
  }
  const skins = [];
  const seenIds = new Set();
  for (let i = 0; i < rawSkins.length; i += 1) {
    const res = normalizeLockedSkin(rawSkins[i], i);
    if (res.error) return res;
    if (seenIds.has(res.skin.skinId)) {
      res.skin.skinId = `${res.skin.skinId}_${i + 1}`;
    }
    seenIds.add(res.skin.skinId);
    skins.push(res.skin);
  }
  return { skins };
}

export function extractXhsProfileUidFromUrl(urlStr = '') {
  const s = String(urlStr || '').trim();
  if (!s) return '';
  if (/\/user\/profile\/[0-9a-fA-F]{24}\/[0-9a-fA-F]{24}/.test(s)) return '';
  const m = s.match(/xiaohongshu\.com\/user\/profile\/([0-9a-fA-F]{24})(?:[/?#]|$)/i);
  return m ? m[1].toLowerCase() : '';
}

export function parseBenchmarkBloggerLink(rawInput) {
  const raw = String(rawInput || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  if (!raw) {
    return { ok: false, error: '请填入对标博主的小红书主页链接（不能为空）' };
  }

  // Reject single-note links explicitly
  if (/xiaohongshu\.com\/(?:explore|discovery\/item)\/[A-Za-z0-9_-]+/i.test(raw)) {
    return {
      ok: false,
      error: '这是单篇笔记链接，请填入对标博主的个人主页链接（/user/profile/... 或 xhslink.com/...）',
    };
  }
  if (/xiaohongshu\.com\/user\/profile\/[A-Za-z0-9_-]+\/[0-9a-fA-F]{24}/i.test(raw)) {
    return {
      ok: false,
      error: '这是单篇笔记链接，请填入对标博主的个人主页链接（/user/profile/... 或 xhslink.com/...）',
    };
  }

  // Match full profile URL (with optional share text around it)
  const fullMatch = raw.match(
    /https?:\/\/(?:www\.|m\.)?xiaohongshu\.com\/user\/profile\/[A-Za-z0-9_-]+(?:\?[^\s"'<>，,。)）】\]]*)?/i
  );
  if (fullMatch) {
    const profileUrl = fullMatch[0].replace(/[，,。)）】\]>]+$/, '');
    const xhsUserId = extractXhsProfileUidFromUrl(profileUrl);
    return { ok: true, profileUrl, xhsUserId, isShortLink: false };
  }
  const bareFullMatch = raw.match(
    /(?:^|\s)((?:www\.|m\.)?xiaohongshu\.com\/user\/profile\/[A-Za-z0-9_-]+(?:\?[^\s"'<>，,。)）】\]]*)?)/i
  );
  if (bareFullMatch) {
    const profileUrl = `https://${bareFullMatch[1].replace(/[，,。)）】\]>]+$/, '')}`;
    const xhsUserId = extractXhsProfileUidFromUrl(profileUrl);
    return { ok: true, profileUrl, xhsUserId, isShortLink: false };
  }

  // Match XHS short share link (xhslink.com/...)
  const shortMatch = raw.match(/https?:\/\/xhslink\.com\/[A-Za-z0-9/_-]+/i);
  if (shortMatch) {
    const profileUrl = shortMatch[0].replace(/[，,。)）】\]>]+$/, '');
    return { ok: true, profileUrl, xhsUserId: '', isShortLink: true };
  }
  const bareShortMatch = raw.match(/(?:^|\s)(xhslink\.com\/[A-Za-z0-9/_-]+)/i);
  if (bareShortMatch) {
    const profileUrl = `https://${bareShortMatch[1].replace(/[，,。)）】\]>]+$/, '')}`;
    return { ok: true, profileUrl, xhsUserId: '', isShortLink: true };
  }

  return {
    ok: false,
    error:
      '对标博主必须填入小红书主页链接（如 https://www.xiaohongshu.com/user/profile/... 或 https://xhslink.com/...），不能只填名称或小红书号',
  };
}

export function normalizeBenchmarkAccountsForStage0(rawList = [], existingList = []) {
  const existingById = new Map((existingList || []).map((b) => [String(b?.id || ''), b]));
  const items = Array.isArray(rawList) ? rawList.filter((b) => b && typeof b === 'object').slice(0, 3) : [];
  if (items.length === 0) return [];
  const rawWeights = items.map((b) => {
    const w = Number(b.weight);
    return Number.isFinite(w) && w > 0 ? w : 1 / items.length;
  });
  const totalWeight = rawWeights.reduce((acc, w) => acc + w, 0) || 1;
  return items.map((b, idx) => {
    const id = String(b.id || `bm_${idx + 1}`).trim();
    const prev = existingById.get(id) || null;
    const rawCandidate = String(b.profileUrl || b.profile_url || b.rawInput || prev?.profileUrl || prev?.rawInput || '').trim();
    const parsedLink = parseBenchmarkBloggerLink(rawCandidate);
    const profileUrl = parsedLink.ok
      ? parsedLink.profileUrl
      : String(b.profileUrl || b.profile_url || prev?.profileUrl || '').trim();
    const rawInput = parsedLink.ok
      ? parsedLink.profileUrl
      : String(b.rawInput || prev?.rawInput || '').trim();
    const xhsUserId = String(
      b.xhsUserId || b.xhs_user_id || parsedLink.xhsUserId || prev?.xhsUserId || ''
    ).trim();
    const nickname = String(
      b.nickname ||
        prev?.nickname ||
        b.handle ||
        (xhsUserId ? `小红书博主(${xhsUserId.slice(-6)})` : `对标账号${idx + 1}`)
    ).trim();
    const rawHandle = String(b.handle || prev?.handle || `@${nickname.replace(/^@/, '')}`).trim();
    const handle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
    const styleNote = String(b.styleNote || b.style_note || prev?.styleNote || '').trim().slice(0, 160);
    const weight = Number((rawWeights[idx] / totalWeight).toFixed(2));
    const { lockedUntil: _dropLock, ...restPrev } = prev || {};
    return {
      ...restPrev,
      id,
      nickname,
      handle,
      rawInput: rawInput || nickname,
      ...(profileUrl ? { profileUrl } : {}),
      ...(xhsUserId ? { xhsUserId } : {}),
      weight,
      ...(styleNote ? { styleNote } : {}),
    };
  });
}

const KNOWN_CREATOR_DEFAULTS = new Map([
  [
    'c-1',
    {
      trackId: 'oily_acne',
      operatorId: 'op_manmanzi',
      accountTier: 'L1_REAL_OLD_ACCOUNT',
      accountUniqueKeywords: ['水杨酸湿敷', '下巴反复长痘', '油敏皮面霜'],
      benchmarkAccounts: [
        {
          id: 'bm-c1-1',
          nickname: '在野的护肤日历',
          handle: '@在野的护肤日历',
          rawInput: '在野的护肤日历',
          xhsUserId: '26298171083',
          weight: 0.5,
          styleNote: '纯实拍+口语化大实话，短行分段',
        },
        {
          id: 'bm-c1-2',
          nickname: '成分党老陈',
          handle: '@成分党老陈',
          rawInput: '成分党老陈',
          weight: 0.3,
          styleNote: '浅底大瓶对比+省流清单',
        },
        {
          id: 'bm-c1-3',
          nickname: '油皮自救手册',
          handle: '@油皮自救手册',
          rawInput: '油皮自救手册',
          weight: 0.2,
          styleNote: '极简白底表格内页',
        },
      ],
      hardBoundaries: ['不露脸出镜', '禁用医疗根治词', '禁用黑底与刺眼红条'],
    },
  ],
  [
    'c-2',
    {
      trackId: 'oily_acne',
      operatorId: 'op_manmanzi',
      accountTier: 'L1_REAL_OLD_ACCOUNT',
      accountUniqueKeywords: ['敏肌停敷面膜', '两颊泛红修护', '同城测肤实录'],
      benchmarkAccounts: [
        {
          id: 'bm-c2-1',
          nickname: '安福路敏肌日志',
          handle: '@安福路敏肌日志',
          rawInput: '安福路敏肌日志',
          weight: 0.6,
          styleNote: '门店桌面实拍极简风',
        },
        {
          id: 'bm-c2-2',
          nickname: '屏障修护笔记',
          handle: '@屏障修护笔记',
          rawInput: '屏障修护笔记',
          weight: 0.4,
          styleNote: '浅底大瓶主视觉',
        },
      ],
      hardBoundaries: ['不夸大院线疗效', '禁用黑底大红条'],
    },
  ],
  [
    'c-4',
    {
      trackId: 'antiaging',
      operatorId: 'op_manmanzi',
      accountTier: 'L1_REAL_OLD_ACCOUNT',
      accountUniqueKeywords: ['28岁垮脸自救', '轻熟肌精简抗老', 'A醇耐受公式'],
      benchmarkAccounts: [
        {
          id: 'bm-c4-1',
          nickname: '轻熟肌精简指南',
          handle: '@轻熟肌精简指南',
          rawInput: '轻熟肌精简指南',
          weight: 0.6,
          styleNote: '浅底大瓶+极简白底清单',
        },
        {
          id: 'bm-c4-2',
          nickname: '熟龄面霜实测录',
          handle: '@熟龄面霜实测录',
          rawInput: '熟龄面霜实测录',
          weight: 0.4,
          styleNote: '自然光桌面实拍',
        },
      ],
      hardBoundaries: ['禁用逆龄换头词', '保留孕妇慎用提示'],
    },
  ],
  [
    'c-3',
    {
      trackId: 'luxury_skincare',
      operatorId: 'op_ops_default',
      accountTier: 'L1_REAL_OLD_ACCOUNT',
      accountUniqueKeywords: ['高客单礼盒审美', '居家质感桌面', '真实不吹嘘日常'],
      benchmarkAccounts: [
        {
          id: 'bm-c3-1',
          nickname: '松弛感生活手账',
          handle: '@松弛感生活手账',
          rawInput: '松弛感生活手账',
          weight: 1.0,
          styleNote: '自然光实拍+短文字',
        },
      ],
      hardBoundaries: ['保持真实生活口吻', '不写虚假功效'],
    },
  ],
  [
    'c-ai-1',
    {
      trackId: 'ingredient_nerd',
      operatorId: 'op_platform',
      accountTier: 'L2_TEST_POOL',
      accountUniqueKeywords: ['控油水省流对比', '配方表红黑榜', '平价成分实测'],
      benchmarkAccounts: [
        {
          id: 'bm-ai-1',
          nickname: '成分避坑研究所',
          handle: '@成分避坑研究所',
          rawInput: '成分避坑研究所',
          weight: 1.0,
          styleNote: '极简白底对比表',
        },
      ],
      hardBoundaries: ['严格遵守护肤合规词库'],
    },
  ],
  [
    'c-ob-1797862535617-00ebfd6a',
    {
      trackId: 'ingredient_nerd',
      operatorId: 'op_manmanzi',
      accountTier: 'L1_REAL_OLD_ACCOUNT',
      accountUniqueKeywords: [],
      benchmarkAccounts: [
        {
          id: 'bm-mmz-1',
          nickname: '钮祜禄芝士（护肤成分版',
          handle: '@钮祜禄芝士（护肤成分版',
          rawInput: '钮祜禄芝士（护肤成分版',
          weight: 0.6,
          styleNote: '纯实拍大瓶+极简清单',
        },
        {
          id: 'bm-mmz-2',
          nickname: '懂成分的甄嬛（活人版）',
          handle: '@懂成分的甄嬛（活人版）',
          rawInput: '懂成分的甄嬛（活人版）',
          weight: 0.4,
          styleNote: '白底参数表+口语碎行',
        },
      ],
      hardBoundaries: ['不露脸出镜', '仅居家桌面/手背实拍', '禁用黑底红条'],
    },
  ],
  [
    'c-ob-1798027708489-98417ec6',
    {
      trackId: 'ingredient_nerd',
      operatorId: 'op_manmanzi',
      accountTier: 'L1_REAL_OLD_ACCOUNT',
      accountUniqueKeywords: [],
      benchmarkAccounts: [
        {
          id: 'bm-jj-1',
          nickname: '比格是个成分党（护肤版）',
          handle: '@比格是个成分党（护肤版）',
          rawInput: '比格是个成分党（护肤版）',
          weight: 0.4,
          styleNote: '成分对比拆解+实测体感',
        },
        {
          id: 'bm-jj-2',
          nickname: '懂成分的甄嬛（活人版）',
          handle: '@懂成分的甄嬛（活人版）',
          rawInput: '懂成分的甄嬛（活人版）',
          weight: 0.35,
          styleNote: '白底参数表+口语碎行',
        },
        {
          id: 'bm-jj-3',
          nickname: '摸鱼的Ep',
          handle: '@摸鱼的Ep',
          rawInput: '摸鱼的Ep',
          weight: 0.25,
          styleNote: '活人感日常分享',
        },
      ],
      hardBoundaries: ['不露脸拍摄/出镜', '仅居家/桌面场景，不拍门店或外部场地'],
    },
  ],
]);

export function resolveDefaultCreatorTrackConfig(creator, trackGroups = createDefaultTrackGroups()) {
  const id = String(creator?.id || '').trim();
  const name = String(creator?.name || '').trim();
  const hay = `${name} ${creator?.niche || ''} ${creator?.roleTitle || ''} ${creator?.personaNotes || ''}`;

  if (KNOWN_CREATOR_DEFAULTS.has(id)) {
    return KNOWN_CREATOR_DEFAULTS.get(id);
  }
  if (name.includes('馒馒子')) {
    return KNOWN_CREATOR_DEFAULTS.get('c-ob-1797862535617-00ebfd6a');
  }
  if (name.includes('可可爱')) {
    return {
      trackId: 'ingredient_nerd',
      operatorId: 'op_manmanzi',
      accountTier: 'L1_REAL_OLD_ACCOUNT',
      accountUniqueKeywords: ['百元成分替代', '敏肌温和刷酸', '平价精华红黑榜'],
      benchmarkAccounts: KNOWN_CREATOR_DEFAULTS.get('c-ob-1797862535617-00ebfd6a').benchmarkAccounts,
      hardBoundaries: ['不露脸出镜', '禁用医疗宣称'],
    };
  }
  if (name.includes('梨的护肤')) {
    return {
      trackId: 'oily_acne',
      operatorId: 'op_manmanzi',
      accountTier: 'L1_REAL_OLD_ACCOUNT',
      accountUniqueKeywords: ['油皮控油水乳', '闭口粉刺清理', '夏季精简护肤'],
      benchmarkAccounts: KNOWN_CREATOR_DEFAULTS.get('c-1').benchmarkAccounts,
      hardBoundaries: ['禁用黑底红条', '不编造实测经历'],
    };
  }
  if (name.includes('静静')) {
    return KNOWN_CREATOR_DEFAULTS.get('c-ob-1798027708489-98417ec6');
  }
  if (name.includes('陆恒')) {
    return {
      trackId: 'oily_acne',
      operatorId: 'op_manmanzi',
      accountTier: 'L1_REAL_OLD_ACCOUNT',
      accountUniqueKeywords: ['脂溢性皮炎日常', '脸颊退红维稳', '精简洗护避坑'],
      benchmarkAccounts: KNOWN_CREATOR_DEFAULTS.get('c-2').benchmarkAccounts,
      hardBoundaries: ['不替代就医诊断', '禁用医疗根治词'],
    };
  }

  let inferredTrack = 'oily_acne';
  if (/脂皮|玫瑰痤疮|泛红|敏感|油痘|痘肌|闭口|刷酸/.test(hay)) inferredTrack = 'oily_acne';
  else if (/成分|配方|早C晚A|烟酰胺/.test(hay)) inferredTrack = 'ingredient_nerd';
  else if (/抗老|抗衰|垮脸|淡纹|A醇/.test(hay)) inferredTrack = 'antiaging';
  else if (/干皮|起皮|卡粉|保湿/.test(hay)) inferredTrack = 'dry_skin';
  else if (/贵妇|高端|大牌/.test(hay)) inferredTrack = 'luxury_skincare';
  else if (/减脂|减肥|掉秤|热量/.test(hay)) inferredTrack = 'fat_loss';
  else if (/内调|鱼油|补剂|大健康/.test(hay)) inferredTrack = 'wellness_internal';

  const track = (trackGroups || []).find((t) => t.trackId === inferredTrack) || trackGroups[0];
  const existingKw = normalizeKeywordsExactList(creator?.defaultKeywords || creator?.monitorKeywords || [], 3);
  const fallbackPool = {
    ingredient_nerd: [],
    oily_acne: ['油皮控油洁面', '下巴闭口护理', '刷酸建立耐受'],
    dry_skin: ['干皮保湿面霜', '秋冬卡粉自救', '以油养肤实测'],
    antiaging: ['淡纹精华对比', 'A醇耐受公式', '轻熟肌精简抗老'],
    luxury_skincare: ['高保湿贵妇霜', '抗老面霜空瓶', '大牌使用门槛'],
    fat_loss: ['高蛋白减脂餐', '外食控卡技巧', '平台期突破'],
    wellness_internal: ['高纯度鱼油实测', '熬夜内调习惯', '补剂搭配避坑'],
  }[track?.trackId || 'oily_acne'] || ['日常护肤实测', '精简选品避坑', '真实肤感反馈'];

  const uniqueKw = [];
  const pubSet = new Set((track?.groupPublicKeywords || []).map((k) => cleanKeywordToken(k).toLowerCase()));
  for (const k of [...existingKw, ...fallbackPool]) {
    const clean = cleanKeywordToken(k);
    if (!clean || pubSet.has(clean.toLowerCase())) continue;
    if (uniqueKw.some((x) => x.toLowerCase() === clean.toLowerCase())) continue;
    uniqueKw.push(clean);
    if (uniqueKw.length >= 3) break;
  }

  return {
    trackId: track?.trackId || 'oily_acne',
    operatorId: 'op_manmanzi',
    accountTier: 'L1_REAL_OLD_ACCOUNT',
    accountUniqueKeywords: uniqueKw,
    benchmarkAccounts: [
      {
        id: `bm-${id || 'def'}-1`,
        nickname: creator?.defaultBenchmarkBlogger || '在野的护肤日历',
        handle: creator?.defaultBenchmarkBlogger
          ? (creator.defaultBenchmarkBlogger.startsWith('@')
              ? creator.defaultBenchmarkBlogger
              : `@${creator.defaultBenchmarkBlogger}`)
          : '@在野的护肤日历',
        rawInput: creator?.defaultBenchmarkBlogger || '在野的护肤日历',
        weight: 1.0,
        styleNote: '纯实拍极简风格',
      },
    ],
    hardBoundaries: ['不编造实测体验', '禁用黑底红条'],
  };
}

function getDefaultMonthlyReviewDue() {
  const { dateStr } = getBeijingNow();
  const [y, m, d] = dateStr.split('-').map((n) => Number(n));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return '2027-01-26';
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + 30);
  return dt.toISOString().slice(0, 10);
}

export function ensureTrackGroupsInDb(db) {
  let mutated = false;
  if (!Array.isArray(db.trackGroups) || db.trackGroups.length === 0) {
    db.trackGroups = createDefaultTrackGroups();
    return true;
  }
  const defaults = createDefaultTrackGroups();
  const canonicalIds = new Set(defaults.map((d) => d.trackId));
  const filtered = db.trackGroups.filter((t) => {
    if (!t || !t.trackId) return false;
    if (t.trackId in LEGACY_TRACK_ID_MAP) return false;
    return canonicalIds.has(t.trackId);
  });
  if (filtered.length !== db.trackGroups.length) {
    mutated = true;
  }
  const existingById = new Map(filtered.map((t) => [t.trackId, t]));
  const nextGroups = [];
  for (const def of defaults) {
    const existing = existingById.get(def.trackId);
    if (existing) {
      nextGroups.push(existing);
    } else {
      nextGroups.push(def);
      mutated = true;
    }
  }
  if (
    nextGroups.length !== db.trackGroups.length ||
    nextGroups.some((t, i) => t.trackId !== db.trackGroups[i]?.trackId)
  ) {
    db.trackGroups = nextGroups;
    mutated = true;
  }
  for (const t of db.trackGroups) {
    if (!t) continue;
    const cleaned = normalizeKeywordsExactList(t.groupPublicKeywords || t.group_public_keywords || [], 3);
    if (JSON.stringify(cleaned) !== JSON.stringify(t.groupPublicKeywords)) {
      t.groupPublicKeywords = cleaned;
      mutated = true;
    }
    if (t.status !== 'active' && t.status !== 'reserved') {
      t.status = t.trackId === 'wellness_internal' ? 'reserved' : 'active';
      mutated = true;
    }
    if (!t.complianceProfile) {
      t.complianceProfile = 'skincare_general';
      mutated = true;
    }
  }
  return mutated;
}

export function normalizeCreatorStage0Fields(creator, trackGroups = []) {
  if (!creator || typeof creator !== 'object') return false;
  let mutated = false;
  const defaults = resolveDefaultCreatorTrackConfig(creator, trackGroups);

  const trackMap = new Map((trackGroups || []).map((t) => [t.trackId, t]));
  if (creator.trackId === 'seborrheic_rosacea') {
    creator.trackId = 'oily_acne';
    mutated = true;
  } else if (creator.trackId === 'dry_antiaging') {
    creator.trackId = String(creator.name || '').includes('静静') ? 'ingredient_nerd' : 'antiaging';
    mutated = true;
  }
  if (!creator.trackId || !trackMap.has(creator.trackId)) {
    creator.trackId = defaults.trackId;
    mutated = true;
  }
  if (!creator.operatorId) {
    creator.operatorId = defaults.operatorId;
    mutated = true;
  }
  if (creator.accountTier !== 'L1_REAL_OLD_ACCOUNT' && creator.accountTier !== 'L2_TEST_POOL') {
    creator.accountTier = defaults.accountTier;
    mutated = true;
  }
  if (!Array.isArray(creator.accountUniqueKeywords)) {
    creator.accountUniqueKeywords = [...defaults.accountUniqueKeywords];
    mutated = true;
  } else {
    const cleanedUnique = normalizeKeywordsExactList(creator.accountUniqueKeywords, 3);
    if (JSON.stringify(cleanedUnique) !== JSON.stringify(creator.accountUniqueKeywords)) {
      creator.accountUniqueKeywords = cleanedUnique;
      mutated = true;
    }
  }

  if (!Array.isArray(creator.benchmarkAccounts)) {
    creator.benchmarkAccounts = normalizeBenchmarkAccountsForStage0(defaults.benchmarkAccounts, []);
    mutated = true;
  } else if (creator.benchmarkAccounts.length > 0) {
    const normalizedBm = normalizeBenchmarkAccountsForStage0(
      creator.benchmarkAccounts,
      creator.benchmarkAccounts
    );
    const hasHandleWeight = creator.benchmarkAccounts.every(
      (b) => b && typeof b.handle === 'string' && typeof b.weight === 'number'
    );
    if (!hasHandleWeight) {
      creator.benchmarkAccounts = normalizedBm;
      mutated = true;
    }
  }

  if (!Array.isArray(creator.lockedSkins) || creator.lockedSkins.length === 0) {
    creator.lockedSkins = buildDefaultLockedSkinsForTrack(creator.trackId, creator.benchmarkAccounts);
    mutated = true;
  } else {
    const res = normalizeLockedSkinsList(creator.lockedSkins);
    if (res.error) {
      creator.lockedSkins = buildDefaultLockedSkinsForTrack(creator.trackId, creator.benchmarkAccounts);
      mutated = true;
    }
  }

  if (!Array.isArray(creator.hardBoundaries)) {
    creator.hardBoundaries = [...defaults.hardBoundaries];
    mutated = true;
  }
  if (!creator.monthlyReviewDue || !/^\d{4}-\d{2}-\d{2}$/.test(String(creator.monthlyReviewDue))) {
    creator.monthlyReviewDue = getDefaultMonthlyReviewDue();
    mutated = true;
  }

  const track = trackMap.get(creator.trackId);
  const groupPublic = track?.groupPublicKeywords || [];
  const nextEffective = computeEffectiveKeywords(groupPublic, creator.accountUniqueKeywords);
  if (JSON.stringify(nextEffective) !== JSON.stringify(creator.effectiveKeywords)) {
    creator.effectiveKeywords = nextEffective;
    mutated = true;
  }

  return mutated;
}

export function recomputeCreatorsEffectiveKeywords(db) {
  const trackMap = new Map((db.trackGroups || []).map((t) => [t.trackId, t]));
  let mutated = false;
  for (const c of db.creators || []) {
    if (!c) continue;
    const track = trackMap.get(c.trackId) || db.trackGroups?.[0];
    const groupPublic = track?.groupPublicKeywords || [];
    const nextEffective = computeEffectiveKeywords(groupPublic, c.accountUniqueKeywords || []);
    if (JSON.stringify(nextEffective) !== JSON.stringify(c.effectiveKeywords)) {
      c.effectiveKeywords = nextEffective;
      mutated = true;
    }
  }
  return mutated;
}

export function buildSharedProfilesSnapshot(db, { orgId = '', creatorFilter = null } = {}) {
  ensureTrackGroupsInDb(db);
  const trackGroups = db.trackGroups || [];
  const trackMap = new Map(trackGroups.map((t) => [t.trackId, t]));

  const normalizedTrackGroups = trackGroups.map((t) => ({
    track_id: t.trackId,
    name: t.name,
    group_public_keywords: normalizeKeywordsExactList(t.groupPublicKeywords || [], 3),
    compliance_profile: String(t.complianceProfile || 'skincare_general'),
    status: t.status === 'reserved' ? 'reserved' : 'active',
  }));

  const targetCreators = (db.creators || []).filter((c) => {
    if (!c || c.accountType === 'platform_ai') return false;
    if (c.orgAdmissionStatus === 'rejected' || c.orgAdmissionStatus === 'removed') return false;
    if (orgId && (c.orgId || 'org-individual') !== orgId) return false;
    if (typeof creatorFilter === 'function' && !creatorFilter(c)) return false;
    return true;
  });

  const benchmarkProfilesIndex = loadHermesBenchmarkProfilesIndex();
  const accountProfiles = targetCreators.map((c) => {
    normalizeCreatorStage0Fields(c, trackGroups);
    const track = trackMap.get(c.trackId) || trackGroups[0];
    const groupPublicKeywords = normalizeKeywordsExactList(track?.groupPublicKeywords || [], 3);
    const accountUniqueKeywords = normalizeKeywordsExactList(c.accountUniqueKeywords || [], 3);
    const effectiveKeywords = computeEffectiveKeywords(groupPublicKeywords, accountUniqueKeywords);
    const benchmarks = normalizeBenchmarkAccountsForStage0(
      c.benchmarkAccounts || [],
      c.benchmarkAccounts || []
    );
    const lockedRes = normalizeLockedSkinsList(
      Array.isArray(c.lockedSkins) && c.lockedSkins.length > 0
        ? c.lockedSkins
        : buildDefaultLockedSkinsForTrack(track?.trackId || 'oily_acne', benchmarks)
    );
    let lockedSkins = lockedRes.skins || buildDefaultLockedSkinsForTrack(track?.trackId || 'oily_acne', benchmarks);
    const alreadyBound = lockedSkins.some((s) => Boolean(s.hermesTemplateId && s.benchmarkRouteId));
    if (!alreadyBound && benchmarkProfilesIndex.size > 0 && benchmarks.length > 0) {
      const bound = buildBenchmarkBoundLockedSkins(track?.trackId || 'oily_acne', benchmarks, benchmarkProfilesIndex);
      if (bound && bound.some((s) => s.templateStatus === 'ready')) {
        lockedSkins = bound;
      }
    }

    return {
      account_id: c.id,
      blogger_id: c.bloggerId || c.id,
      name: c.name,
      xhs_handle: String(c.xhsHandle || `@${c.name}`),
      org_id: c.orgId || 'org-individual',
      operator_id: c.operatorId || 'op_manmanzi',
      account_tier:
        c.accountTier === 'L2_TEST_POOL' ? 'L2_TEST_POOL' : 'L1_REAL_OLD_ACCOUNT',
      track_id: track?.trackId || c.trackId,
      group_public_keywords: groupPublicKeywords,
      account_unique_keywords: accountUniqueKeywords,
      effective_keywords: effectiveKeywords,
      benchmark_accounts: benchmarks.map((b) => ({
        id: b.id,
        nickname: b.nickname,
        handle: b.handle || `@${b.nickname}`,
        xhs_user_id: b.xhsUserId || '',
        ...(b.profileUrl ? { profile_url: b.profileUrl } : {}),
        weight: typeof b.weight === 'number' ? b.weight : 1,
        style_note: b.styleNote || '',
      })),
      locked_skins: lockedSkins.map((s) => ({
        skin_id: s.skinId,
        native_skin_type: s.nativeSkinType,
        name: s.name,
        learned_from: s.learnedFrom,
        cover_mode: s.coverMode,
        font_family: s.fontFamily,
        max_cover_elements: s.maxCoverElements,
        ...(s.benchmarkXhsUserId ? { benchmark_xhs_user_id: s.benchmarkXhsUserId } : {}),
        ...(s.benchmarkNickname ? { benchmark_nickname: s.benchmarkNickname } : {}),
        ...(s.benchmarkRouteId ? { benchmark_route_id: s.benchmarkRouteId } : {}),
        ...(s.hermesTemplateId ? { hermes_template_id: s.hermesTemplateId } : {}),
        ...(s.hermesSubVariant ? { hermes_sub_variant: s.hermesSubVariant } : {}),
        ...(s.copyProfileId ? { copy_profile_id: s.copyProfileId } : {}),
        ...(s.templateStatus ? { template_status: s.templateStatus } : {}),
      })),
      hard_boundaries: Array.isArray(c.hardBoundaries)
        ? c.hardBoundaries.map((x) => String(x || '').trim()).filter(Boolean)
        : [],
      monthly_review_due: c.monthlyReviewDue || getDefaultMonthlyReviewDue(),
    };
  });

  const resolvedOrgId =
    orgId ||
    db.organizations?.find((o) => o && o.id !== 'org-individual')?.id ||
    accountProfiles[0]?.org_id ||
    'org-individual';

  return {
    schema_version: '1.0.0',
    exported_at: new Date().toISOString(),
    source: 'showme',
    org_id: resolvedOrgId,
    track_groups: normalizedTrackGroups,
    account_profiles: accountProfiles,
  };
}

export function validateSharedProfilesSnapshot(snapshot) {
  const errors = [];
  if (!snapshot || typeof snapshot !== 'object') {
    return { valid: false, errors: ['Snapshot must be an object'] };
  }
  if (snapshot.schema_version !== '1.0.0') errors.push('schema_version must be "1.0.0"');
  if (snapshot.source !== 'showme') errors.push('source must be "showme"');
  if (!Array.isArray(snapshot.track_groups) || snapshot.track_groups.length === 0) {
    errors.push('track_groups must be a non-empty array');
  }
  const trackMap = new Map((snapshot.track_groups || []).map((t) => [t.track_id, t]));
  for (const t of snapshot.track_groups || []) {
    if (!t.track_id || !t.name) errors.push(`track_group missing track_id or name`);
    if (!Array.isArray(t.group_public_keywords) || t.group_public_keywords.length > 3) {
      errors.push(`track_group ${t.track_id} group_public_keywords must have 0-3 items`);
    } else if (
      t.group_public_keywords.some((k) => typeof k !== 'string' || !cleanKeywordToken(k)) ||
      normalizeKeywordsExactList(t.group_public_keywords, 10).length !== t.group_public_keywords.length
    ) {
      errors.push(`track_group ${t.track_id} group_public_keywords must be unique non-empty strings`);
    }
  }
  const seenAccountIds = new Set();
  const seenBloggerIds = new Set();
  for (const p of snapshot.account_profiles || []) {
    if (!p.account_id || !p.blogger_id) {
      errors.push(`account_profile missing account_id/blogger_id`);
    } else {
      if (seenAccountIds.has(p.account_id)) {
        errors.push(`duplicate account_id ${p.account_id}`);
      }
      seenAccountIds.add(p.account_id);
      if (seenBloggerIds.has(p.blogger_id)) {
        errors.push(`duplicate blogger_id ${p.blogger_id}`);
      }
      seenBloggerIds.add(p.blogger_id);
    }
    const track = trackMap.get(p.track_id);
    if (!track) {
      errors.push(`account ${p.account_id} references unknown track_id ${p.track_id}`);
    } else if (
      JSON.stringify(p.group_public_keywords || []) !==
      JSON.stringify(track.group_public_keywords || [])
    ) {
      errors.push(
        `account ${p.account_id} group_public_keywords mismatch with track ${p.track_id}`
      );
    }
    if (!Array.isArray(p.account_unique_keywords) || p.account_unique_keywords.length > 3) {
      errors.push(`account ${p.account_id} account_unique_keywords must have 0-3 items`);
    } else if (
      p.account_unique_keywords.some((k) => typeof k !== 'string' || !cleanKeywordToken(k)) ||
      normalizeKeywordsExactList(p.account_unique_keywords, 10).length !== p.account_unique_keywords.length
    ) {
      errors.push(`account ${p.account_id} account_unique_keywords must be unique non-empty strings`);
    }
    const expectedEff = computeEffectiveKeywords(
      p.group_public_keywords || [],
      p.account_unique_keywords || []
    );
    if (JSON.stringify(expectedEff) !== JSON.stringify(p.effective_keywords)) {
      errors.push(`account ${p.account_id} effective_keywords mismatch`);
    }
    if (!Array.isArray(p.locked_skins) || p.locked_skins.length < 1 || p.locked_skins.length > 3) {
      errors.push(`account ${p.account_id} locked_skins must have 1-3 items`);
    } else {
      for (const s of p.locked_skins) {
        if (!STAGE0_NATIVE_SKIN_SET.has(s.native_skin_type)) {
          errors.push(`account ${p.account_id} invalid native_skin_type ${s.native_skin_type}`);
        }
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export function exportSharedProfilesSnapshot(
  db,
  { snapshotPath = getAccountProfilesSnapshotPath(), orgId = '', creatorFilter = null } = {}
) {
  const snapshot = buildSharedProfilesSnapshot(db, { orgId, creatorFilter });
  const validation = validateSharedProfilesSnapshot(snapshot);
  if (!validation.valid) {
    throw new Error(`共享快照校验失败: ${validation.errors.join('; ')}`);
  }

  const targetDir = path.dirname(snapshotPath);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  const tmpPath = `${snapshotPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
    fs.renameSync(tmpPath, snapshotPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    throw err;
  }

  db.sharedProfileExportMeta = {
    snapshotPath,
    lastExportedAt: snapshot.exported_at,
    accountCount: snapshot.account_profiles.length,
    trackGroupCount: snapshot.track_groups.length,
  };

  return {
    snapshotPath,
    exportedAt: snapshot.exported_at,
    snapshot,
  };
}
