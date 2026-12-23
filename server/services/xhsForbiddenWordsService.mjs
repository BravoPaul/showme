import { makeId, sliceChars } from '../utils/ids.mjs';

export const FORBIDDEN_WORD_CATEGORIES = [
  {
    key: 'skincare_symptom',
    label: '护肤症状',
    description: '易触发涉医或情绪夸张审核的皮肤状态词，优先用小红书活人叠字/具象词替代',
  },
  {
    key: 'medical_action',
    label: '医疗药理',
    description: '药物、诊治、医美动作及背书词，优先用社区 Emoji（如 💊 / 🧯）或温和护理词替代',
  },
  {
    key: 'efficacy_claim',
    label: '强功效宣称',
    description: '美白、抗衰、祛斑、速效等高风险功效宣称，优先用备案友好大白话替代',
  },
  {
    key: 'extreme_ad_law',
    label: '极限词',
    description: '违反《广告法》的绝对化、排名、永久类表述，优先用第一人称主观体验替代',
  },
  {
    key: 'traffic_diversion',
    label: '引流交易',
    description: '站外社交/电商导流及硬广交易词，直接安全改写或引导评论区自然交流',
  },
];

const CATEGORY_SET = new Set(FORBIDDEN_WORD_CATEGORIES.map((c) => c.key));

/**
 * Curated graded replacement dictionary (~92 rules).
 * Compound terms are automatically matched longest-first and protected by sentinels so
 * e.g. 「猛药」「中药」「药妆」「药房」「药监局」 are never mangled into 「猛💊」.
 */
export const DEFAULT_XHS_FORBIDDEN_RULES = [
  // 1. 护肤症状（叠字 / 具象活人黑话）
  { id: 'fw_sym_01', category: 'skincare_symptom', word: '皮肤屏障受损', replacement: '墙皮薄', enabled: true },
  { id: 'fw_sym_02', category: 'skincare_symptom', word: '屏障受损', replacement: '墙皮薄', enabled: true },
  { id: 'fw_sym_03', category: 'skincare_symptom', word: '闭口粉刺', replacement: '小颗粒', enabled: true },
  { id: 'fw_sym_04', category: 'skincare_symptom', word: '激素脸', replacement: '脆弱敏感皮', enabled: true },
  { id: 'fw_sym_05a', category: 'skincare_symptom', word: '脂溢性敏感肌', replacement: '脂皮易敏人群', enabled: true },
  { id: 'fw_sym_05b', category: 'skincare_symptom', word: '敏感肌过敏', replacement: '易敏皮不耐受', enabled: true },
  { id: 'fw_sym_05', category: 'skincare_symptom', word: '敏感肌', replacement: '易敏皮', enabled: true },
  { id: 'fw_sym_06a', category: 'skincare_symptom', word: '敏感泛红期', replacement: '敏感易红期', enabled: true },
  { id: 'fw_sym_06b', category: 'skincare_symptom', word: '泛红期', replacement: '易红不稳定期', enabled: true },
  { id: 'fw_sym_06c', category: 'skincare_symptom', word: '偶尔泛红', replacement: '偶尔发红', enabled: true },
  { id: 'fw_sym_06d', category: 'skincare_symptom', word: '容易泛红', replacement: '容易发红', enabled: true },
  { id: 'fw_sym_06e', category: 'skincare_symptom', word: '泛红起皮', replacement: '发红起皮', enabled: true },
  { id: 'fw_sym_06f', category: 'skincare_symptom', word: '泛红脱皮', replacement: '发红起皮', enabled: true },
  { id: 'fw_sym_06j', category: 'skincare_symptom', word: '泛红脱屑', replacement: '发红脱屑', enabled: true },
  { id: 'fw_sym_06k', category: 'skincare_symptom', word: '刺激泛红', replacement: '刺激发红', enabled: true },
  { id: 'fw_sym_06g', category: 'skincare_symptom', word: '急性期泛红', replacement: '状态不稳发红期', enabled: true },
  { id: 'fw_sym_06h', category: 'skincare_symptom', word: '脸泛红', replacement: '脸颊发红', enabled: true },
  { id: 'fw_sym_06i', category: 'skincare_symptom', word: '更易泛红', replacement: '更易发红', enabled: true },
  { id: 'fw_sym_06', category: 'skincare_symptom', word: '泛红', replacement: '红红敏敏', enabled: true },
  { id: 'fw_sym_07a', category: 'skincare_symptom', word: '过敏性皮炎', replacement: '易敏不稳定状态', enabled: true },
  { id: 'fw_sym_07b', category: 'skincare_symptom', word: '过敏风险', replacement: '致敏风险', enabled: true },
  { id: 'fw_sym_07c', category: 'skincare_symptom', word: '过敏自查', replacement: '致敏排查', enabled: true },
  { id: 'fw_sym_07d', category: 'skincare_symptom', word: '过敏源', replacement: '致敏成分', enabled: true },
  { id: 'fw_sym_07e', category: 'skincare_symptom', word: '过敏原', replacement: '致敏成分', enabled: true },
  { id: 'fw_sym_07', category: 'skincare_symptom', word: '过敏', replacement: '不耐受', enabled: true },
  { id: 'fw_sym_08', category: 'skincare_symptom', word: '痤疮', replacement: '红肿豆豆', enabled: true },
  { id: 'fw_sym_09', category: 'skincare_symptom', word: '痘痘', replacement: '豆豆', enabled: true },
  { id: 'fw_sym_10a', category: 'skincare_symptom', word: '越用越烂脸', replacement: '越用越翻车', enabled: true },
  { id: 'fw_sym_10b', category: 'skincare_symptom', word: '越用越烂', replacement: '越用越翻车', enabled: true },
  { id: 'fw_sym_10', category: 'skincare_symptom', word: '烂脸', replacement: '皮肤翻车', enabled: true },
  { id: 'fw_sym_11', category: 'skincare_symptom', word: '爆痘', replacement: '冒豆豆', enabled: true },
  { id: 'fw_sym_12', category: 'skincare_symptom', word: '痘印', replacement: '小印子', enabled: true },
  { id: 'fw_sym_13', category: 'skincare_symptom', word: '湿疹', replacement: '反复红敏', enabled: true },
  { id: 'fw_sym_14', category: 'skincare_symptom', word: '皮炎', replacement: '皮肤闹脾气', enabled: true },
  { id: 'fw_sym_15', category: 'skincare_symptom', word: '激素', replacement: 'J素', enabled: true },
  { id: 'fw_sym_16', category: 'skincare_symptom', word: '发炎', replacement: '闹小脾气', enabled: true },
  { id: 'fw_sym_17', category: 'skincare_symptom', word: '红肿', replacement: '红红鼓鼓', enabled: true },
  { id: 'fw_sym_18', category: 'skincare_symptom', word: '刺痛', replacement: '有点扎脸', enabled: true },
  { id: 'fw_sym_19', category: 'skincare_symptom', word: '粉刺', replacement: '小颗粒', enabled: true },
  { id: 'fw_sym_20', category: 'skincare_symptom', word: '脱发', replacement: '掉发困扰', enabled: true },

  // 2. 医疗药理（Emoji / 社区温和词，复合词优先保护）
  { id: 'fw_med_01', category: 'medical_action', word: '三甲医院同款', replacement: '专业研发背景', enabled: true },
  { id: 'fw_med_02', category: 'medical_action', word: '医院同款', replacement: '专业线思路', enabled: true },
  { id: 'fw_med_03', category: 'medical_action', word: '医生推荐', replacement: '皮肤科老师科普', enabled: true },
  { id: 'fw_med_04', category: 'medical_action', word: '医师认证', replacement: '专业研发背景', enabled: true },
  { id: 'fw_med_05', category: 'medical_action', word: '药监局', replacement: '备案', enabled: true },
  { id: 'fw_med_06', category: 'medical_action', word: '药妆', replacement: '偏精简温和的护肤品', enabled: true },
  { id: 'fw_med_07a', category: 'medical_action', word: '高浓度猛药', replacement: '高浓度猛料', enabled: true },
  { id: 'fw_med_07', category: 'medical_action', word: '猛药', replacement: '高浓度猛料', enabled: true },
  { id: 'fw_med_08', category: 'medical_action', word: '中药', replacement: '草本', enabled: true },
  { id: 'fw_med_09', category: 'medical_action', word: '药房', replacement: '门店', enabled: true },
  { id: 'fw_med_10', category: 'medical_action', word: '医药', replacement: '专业', enabled: true },
  { id: 'fw_med_11', category: 'medical_action', word: '用药', replacement: '用💊', enabled: true },
  { id: 'fw_med_12', category: 'medical_action', word: '药效', replacement: '体感变化', enabled: true },
  { id: 'fw_med_13', category: 'medical_action', word: '医用级', replacement: '温和专业配方', enabled: true },
  { id: 'fw_med_14', category: 'medical_action', word: '医疗级', replacement: '偏温和路线', enabled: true },
  { id: 'fw_med_15', category: 'medical_action', word: '医学级', replacement: '专业研发路线', enabled: true },
  { id: 'fw_med_16', category: 'medical_action', word: '医美级', replacement: '院线感日常护理', enabled: true },
  { id: 'fw_med_17', category: 'medical_action', word: '药', replacement: '💊', enabled: true },
  { id: 'fw_med_18', category: 'medical_action', word: '水光针', replacement: '补水💧护理', enabled: true },
  { id: 'fw_med_19', category: 'medical_action', word: '美白针', replacement: '提亮护理', enabled: true },
  { id: 'fw_med_20', category: 'medical_action', word: '肉毒素', replacement: '表情管理项目', enabled: true },
  { id: 'fw_med_21', category: 'medical_action', word: '注射', replacement: '院线项目', enabled: true },
  { id: 'fw_med_22', category: 'medical_action', word: '消炎', replacement: '灭火🧯', enabled: true },
  { id: 'fw_med_23', category: 'medical_action', word: '抗炎', replacement: '舒缓灭火', enabled: true },
  { id: 'fw_med_24', category: 'medical_action', word: '杀菌', replacement: '净澈清爽', enabled: true },
  { id: 'fw_med_25', category: 'medical_action', word: '处方', replacement: '专业建议', enabled: true },
  { id: 'fw_med_26', category: 'medical_action', word: '刷酸', replacement: '温和焕肤', enabled: true },
  { id: 'fw_med_27', category: 'medical_action', word: '治疗', replacement: '温和调理', enabled: true },
  { id: 'fw_med_28', category: 'medical_action', word: '治愈', replacement: '慢慢养稳', enabled: true },
  { id: 'fw_med_29', category: 'medical_action', word: '根治', replacement: '慢慢改善', enabled: true },
  { id: 'fw_med_30', category: 'medical_action', word: '包治百病', replacement: '适用面挺广', enabled: true },
  { id: 'fw_med_31', category: 'medical_action', word: '包治', replacement: '帮助改善', enabled: true },

  // 3. 强功效宣称（备案友好大白话）
  { id: 'fw_eff_01', category: 'efficacy_claim', word: '7天美白', replacement: '坚持用一阵子提亮', enabled: true },
  { id: 'fw_eff_02', category: 'efficacy_claim', word: '一用就白', replacement: '上脸显透亮', enabled: true },
  { id: 'fw_eff_03', category: 'efficacy_claim', word: '全身变白', replacement: '整体看着更匀净', enabled: true },
  { id: 'fw_eff_04', category: 'efficacy_claim', word: '彻底祛斑', replacement: '慢慢淡化暗沉印子', enabled: true },
  { id: 'fw_eff_05', category: 'efficacy_claim', word: '彻底消除', replacement: '慢慢淡化', enabled: true },
  { id: 'fw_eff_06', category: 'efficacy_claim', word: '去黄气', replacement: '视觉上去暗沉', enabled: true },
  { id: 'fw_eff_07', category: 'efficacy_claim', word: '美白', replacement: '提亮肤色', enabled: true },
  { id: 'fw_eff_08', category: 'efficacy_claim', word: '祛斑', replacement: '淡化暗沉印子', enabled: true },
  { id: 'fw_eff_09', category: 'efficacy_claim', word: '祛痘', replacement: '舒缓控油稳豆豆', enabled: true },
  { id: 'fw_eff_10', category: 'efficacy_claim', word: '去黑头', replacement: '鼻翼看着更干净', enabled: true },
  { id: 'fw_eff_11', category: 'efficacy_claim', word: '去皱纹', replacement: '淡化干纹', enabled: true },
  { id: 'fw_eff_12', category: 'efficacy_claim', word: '抚平细纹', replacement: '让干纹看着浅一点', enabled: true },
  { id: 'fw_eff_13', category: 'efficacy_claim', word: '收缩毛孔', replacement: '视觉细腻毛孔', enabled: true },
  { id: 'fw_eff_14', category: 'efficacy_claim', word: '抗衰老', replacement: '抗初老紧致', enabled: true },
  { id: 'fw_eff_15', category: 'efficacy_claim', word: '抗老', replacement: '抗初老', enabled: true },
  { id: 'fw_eff_16', category: 'efficacy_claim', word: '逆龄', replacement: '显得气色好', enabled: true },
  { id: 'fw_eff_17', category: 'efficacy_claim', word: '细胞再生', replacement: '皮肤状态更稳', enabled: true },
  { id: 'fw_eff_18', category: 'efficacy_claim', word: '绝不过敏', replacement: '敏敏肌相对友好', enabled: true },
  { id: 'fw_eff_19', category: 'efficacy_claim', word: '零刺激', replacement: '体感比较温和', enabled: true },
  { id: 'fw_eff_20', category: 'efficacy_claim', word: '立竿见影', replacement: '用一阵子能看出变化', enabled: true },

  // 4. 广告法极限词（第一人称主观平替）
  { id: 'fw_ext_01', category: 'extreme_ad_law', word: '永久不反弹', replacement: '状态能稳住一阵', enabled: true },
  { id: 'fw_ext_02', category: 'extreme_ad_law', word: '无任何副作用', replacement: '相对温和不怎么挑皮', enabled: true },
  { id: 'fw_ext_03', category: 'extreme_ad_law', word: '无副作用', replacement: '体感比较温和', enabled: true },
  { id: 'fw_ext_04', category: 'extreme_ad_law', word: '100%有效', replacement: '亲测挺稳', enabled: true },
  { id: 'fw_ext_05', category: 'extreme_ad_law', word: '绝对有效', replacement: '对我这种肤质挺友好', enabled: true },
  { id: 'fw_ext_06', category: 'extreme_ad_law', word: '100%', replacement: '大部分情况', enabled: true },
  { id: 'fw_ext_07', category: 'extreme_ad_law', word: '全网第一', replacement: '我手头很顺手的', enabled: true },
  { id: 'fw_ext_08', category: 'extreme_ad_law', word: '销量第一', replacement: '口碑很靠前', enabled: true },
  { id: 'fw_ext_09', category: 'extreme_ad_law', word: '行业第一', replacement: '圈内挺有名', enabled: true },
  { id: 'fw_ext_10', category: 'extreme_ad_law', word: '全网最低价', replacement: '性价比还不错', enabled: true },
  { id: 'fw_ext_11', category: 'extreme_ad_law', word: '全网最低', replacement: '性价比还不错', enabled: true },
  { id: 'fw_ext_12', category: 'extreme_ad_law', word: '第一名', replacement: '排得很靠前', enabled: true },
  { id: 'fw_ext_13', category: 'extreme_ad_law', word: 'TOP1', replacement: '心头好之一', enabled: true },
  { id: 'fw_ext_14', category: 'extreme_ad_law', word: 'NO.1', replacement: '心头好之一', enabled: true },
  { id: 'fw_ext_15', category: 'extreme_ad_law', word: '最好用', replacement: '我很顺手', enabled: true },
  { id: 'fw_ext_16', category: 'extreme_ad_law', word: '最有效', replacement: '体感很明显', enabled: true },
  { id: 'fw_ext_17', category: 'extreme_ad_law', word: '最牛', replacement: '挺能打', enabled: true },
  { id: 'fw_ext_18', category: 'extreme_ad_law', word: '国家级', replacement: '高标准', enabled: true },
  { id: 'fw_ext_19', category: 'extreme_ad_law', word: '世界级', replacement: '挺能打', enabled: true },
  { id: 'fw_ext_20', category: 'extreme_ad_law', word: '天花板', replacement: '心头好', enabled: true },
  { id: 'fw_ext_21', category: 'extreme_ad_law', word: '绝绝子', replacement: '很惊喜', enabled: true },
  { id: 'fw_ext_22', category: 'extreme_ad_law', word: '封神', replacement: '很惊艳', enabled: true },
  { id: 'fw_ext_23', category: 'extreme_ad_law', word: '顶级', replacement: '质感在线', enabled: true },
  { id: 'fw_ext_24', category: 'extreme_ad_law', word: '零风险', replacement: '相对稳妥', enabled: true },
  { id: 'fw_ext_25', category: 'extreme_ad_law', word: '万能', replacement: '多场景都好搭', enabled: true },
  { id: 'fw_ext_26', category: 'extreme_ad_law', word: '独家秘方', replacement: '特色配方思路', enabled: true },
  { id: 'fw_ext_27', category: 'extreme_ad_law', word: '永久', replacement: '比较持久', enabled: true },
  { id: 'fw_ext_28', category: 'extreme_ad_law', word: '绝对', replacement: '真的挺', enabled: true },
  { id: 'fw_ext_29', category: 'extreme_ad_law', word: '包过', replacement: '稳妥一点', enabled: true },
  { id: 'fw_ext_30', category: 'extreme_ad_law', word: '特效', replacement: '集中护理', enabled: true },

  // 5. 站外引流 / 交易红线（直接安全改写或引导自然互动）
  { id: 'fw_trf_01', category: 'traffic_diversion', word: '加微信', replacement: '关注我交流', enabled: true },
  { id: 'fw_trf_02', category: 'traffic_diversion', word: '微信号', replacement: '主页动态', enabled: true },
  { id: 'fw_trf_03', category: 'traffic_diversion', word: '加V', replacement: '评论区聊聊', enabled: true },
  { id: 'fw_trf_04', category: 'traffic_diversion', word: '加微', replacement: '评论区聊聊', enabled: true },
  { id: 'fw_trf_05', category: 'traffic_diversion', word: 'V信', replacement: '主页动态', enabled: true },
  { id: 'fw_trf_06', category: 'traffic_diversion', word: 'VX', replacement: '评论区', enabled: true },
  { id: 'fw_trf_07', category: 'traffic_diversion', word: '私信领', replacement: '评论区聊聊', enabled: true },
  { id: 'fw_trf_08', category: 'traffic_diversion', word: '私聊', replacement: '评论区聊', enabled: true },
  { id: 'fw_trf_09', category: 'traffic_diversion', word: '评论区扣1', replacement: '评论区说说你的肤质', enabled: true },
  { id: 'fw_trf_10', category: 'traffic_diversion', word: '拼多多', replacement: '线上渠道', enabled: true },
  { id: 'fw_trf_11', category: 'traffic_diversion', word: '淘宝', replacement: '线上渠道', enabled: true },
  { id: 'fw_trf_12', category: 'traffic_diversion', word: '天猫', replacement: '官方渠道', enabled: true },
  { id: 'fw_trf_13', category: 'traffic_diversion', word: '京东', replacement: '官方渠道', enabled: true },
  { id: 'fw_trf_14', category: 'traffic_diversion', word: '某宝', replacement: '线上渠道', enabled: true },
  { id: 'fw_trf_15', category: 'traffic_diversion', word: '无效退款', replacement: '体验因人而异', enabled: true },
];

export function createDefaultForbiddenWordSettings() {
  return {
    customRules: [],
    overrides: {},
    disabledIds: [],
  };
}

export function normalizeForbiddenWordSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const customRules = Array.isArray(src.customRules)
    ? src.customRules
        .map((r) => {
          const word = String(r?.word || '').trim();
          if (!word) return null;
          const cat = CATEGORY_SET.has(r?.category) ? r.category : 'extreme_ad_law';
          return {
            id: String(r?.id || makeId('fw_c')).trim(),
            category: cat,
            word: sliceChars(word, 0, 40),
            replacement: sliceChars(String(r?.replacement ?? '').trim(), 0, 40),
            enabled: r?.enabled !== false,
            isCustom: true,
          };
        })
        .filter(Boolean)
    : [];

  const overrides = {};
  if (src.overrides && typeof src.overrides === 'object') {
    for (const [id, val] of Object.entries(src.overrides)) {
      if (!id || !val || typeof val !== 'object') continue;
      const clean = {};
      if (typeof val.replacement === 'string') {
        clean.replacement = sliceChars(val.replacement.trim(), 0, 40);
      }
      if (typeof val.word === 'string' && val.word.trim()) {
        clean.word = sliceChars(val.word.trim(), 0, 40);
      }
      if (val.category && CATEGORY_SET.has(val.category)) {
        clean.category = val.category;
      }
      if (Object.keys(clean).length > 0) overrides[id] = clean;
    }
  }

  const disabledIds = Array.isArray(src.disabledIds)
    ? [...new Set(src.disabledIds.map((id) => String(id || '').trim()).filter(Boolean))]
    : [];

  return { customRules, overrides, disabledIds };
}

export function getEffectiveForbiddenWordRules(db = null) {
  const settings = normalizeForbiddenWordSettings(db?.forbiddenWordSettings);
  const disabledSet = new Set(settings.disabledIds);

  const builtins = DEFAULT_XHS_FORBIDDEN_RULES.map((rule) => {
    const ov = settings.overrides[rule.id] || {};
    return {
      id: rule.id,
      category: ov.category || rule.category,
      word: ov.word || rule.word,
      replacement: ov.replacement !== undefined ? ov.replacement : rule.replacement,
      enabled: !disabledSet.has(rule.id),
      isCustom: false,
    };
  });

  const merged = [...builtins, ...settings.customRules].sort((a, b) => {
    const lenDiff = b.word.length - a.word.length;
    if (lenDiff !== 0) return lenDiff;
    return a.id.localeCompare(b.id);
  });

  const activeCount = merged.filter((r) => r.enabled).length;
  return {
    rules: merged,
    settings,
    totalCount: merged.length,
    activeCount,
    customCount: settings.customRules.length,
    disabledCount: disabledSet.size,
  };
}

export function updateForbiddenWordSettings(db, payload = {}) {
  const current = normalizeForbiddenWordSettings(db?.forbiddenWordSettings);
  const next = {
    customRules: payload.customRules !== undefined ? payload.customRules : current.customRules,
    overrides: payload.overrides !== undefined ? payload.overrides : current.overrides,
    disabledIds: payload.disabledIds !== undefined ? payload.disabledIds : current.disabledIds,
  };
  db.forbiddenWordSettings = normalizeForbiddenWordSettings(next);
  return getEffectiveForbiddenWordRules(db);
}

export function resetForbiddenWordSettings(db) {
  db.forbiddenWordSettings = createDefaultForbiddenWordSettings();
  return getEffectiveForbiddenWordRules(db);
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildExemptList(adBrief = null, exemptWords = []) {
  const pool = [
    ...(Array.isArray(adBrief?.mustIncludeKeywords)
      ? adBrief.mustIncludeKeywords.map((k) => String(k || '').replace(/^#/, '').trim())
      : []),
    String(adBrief?.brandName || '').trim(),
    String(adBrief?.productName || '').trim(),
    ...(Array.isArray(exemptWords) ? exemptWords.map((w) => String(w || '').trim()) : []),
  ].filter(Boolean);
  return [...new Set(pool)].sort((a, b) => b.length - a.length);
}

function maskProtectedSegments(rawText, exemptList = []) {
  const masks = [];
  let work = String(rawText || '');

  // 1. Protect #hashtags (keep hashtags intact to avoid breaking XHS discovery tags)
  work = work.replace(/#[^\s#\[\]]+/g, (match) => {
    const token = `\uE000P${masks.length}\uE001`;
    masks.push({ token, value: match });
    return token;
  });

  // 2. Protect explicit exempt phrases (brandName, productName, ad mustIncludeKeywords)
  for (const phrase of exemptList) {
    if (!phrase) continue;
    const isAscii = /[A-Za-z]/.test(phrase);
    const re = new RegExp(escapeRegExp(phrase), isAscii ? 'gi' : 'g');
    work = work.replace(re, (match) => {
      const token = `\uE000P${masks.length}\uE001`;
      masks.push({ token, value: match });
      return token;
    });
  }

  return { masked: work, masks };
}

function unmaskSegments(text, masks = []) {
  let out = String(text || '');
  for (let i = masks.length - 1; i >= 0; i -= 1) {
    out = out.split(masks[i].token).join(masks[i].value);
  }
  return out;
}

function buildEffectiveRuleList({ db = null, org = null, adBrief = null }) {
  const { rules } = getEffectiveForbiddenWordRules(db);
  const disabledSet = new Set(
    rules.filter((r) => !r.enabled && r.word).map((r) => r.word.toLowerCase())
  );
  const active = rules.filter((r) => r.enabled && r.word);
  const byLowerWord = new Map();
  for (const r of active) {
    byLowerWord.set(r.word.toLowerCase(), r);
  }

  const extras = [
    ...(Array.isArray(adBrief?.forbiddenWords) ? adBrief.forbiddenWords : []),
    ...(Array.isArray(org?.forbiddenWords) ? org.forbiddenWords : []),
  ]
    .map((w) => String(w || '').trim())
    .filter(Boolean);

  for (const fw of extras) {
    const key = fw.toLowerCase();
    if (byLowerWord.has(key) || disabledSet.has(key)) continue;
    active.push({
      id: `org_fw_${key}`,
      category: 'extreme_ad_law',
      word: fw,
      replacement: '',
      enabled: true,
      isCustom: true,
    });
    byLowerWord.set(key, active[active.length - 1]);
  }

  // Strictly longest-first so compound words win over single-character rules (e.g. 猛药 > 药)
  return active.sort((a, b) => b.word.length - a.word.length);
}

export function applyForbiddenWordReplacements(
  text,
  { db = null, org = null, adBrief = null, exemptWords = [] } = {}
) {
  const input = String(text || '');
  if (!input) return { text: '', replacements: [], replacedCount: 0 };

  const exemptList = buildExemptList(adBrief, exemptWords);
  const { masked, masks } = maskProtectedSegments(input, exemptList);
  const rules = buildEffectiveRuleList({ db, org, adBrief });

  // Single-pass sentinel replacement prevents cascading re-matches
  const outMasks = [];
  const hitMap = new Map();
  let work = masked;

  for (const rule of rules) {
    if (!rule.word) continue;
    const isAscii = /[\x20-\x7E]/.test(rule.word) && /[A-Za-z]/.test(rule.word);
    const re = new RegExp(escapeRegExp(rule.word), isAscii ? 'gi' : 'g');
    let hitCount = 0;
    work = work.replace(re, () => {
      hitCount += 1;
      const token = `\uE002R${outMasks.length}\uE003`;
      outMasks.push({ token, value: rule.replacement });
      return token;
    });
    if (hitCount > 0) {
      const k = `${rule.word}→${rule.replacement}`;
      const existing = hitMap.get(k);
      if (existing) {
        existing.count += hitCount;
      } else {
        hitMap.set(k, {
          word: rule.word,
          replacement: rule.replacement,
          category: rule.category,
          count: hitCount,
        });
      }
    }
  }

  for (let i = outMasks.length - 1; i >= 0; i -= 1) {
    work = work.split(outMasks[i].token).join(outMasks[i].value);
  }
  const finalText = unmaskSegments(work, masks);
  const replacements = [...hitMap.values()];
  const replacedCount = replacements.reduce((s, r) => s + r.count, 0);
  return { text: finalText, replacements, replacedCount };
}

export function detectForbiddenWordHits(
  text,
  { db = null, org = null, adBrief = null, exemptWords = [] } = {}
) {
  const input = String(text || '');
  if (!input) return [];
  const res = applyForbiddenWordReplacements(input, { db, org, adBrief, exemptWords });
  return res.replacements.map((r) => ({
    word: r.word,
    replacement: r.replacement,
    category: r.category,
  }));
}

function mergeHitArrays(...arrays) {
  const map = new Map();
  for (const arr of arrays) {
    if (!Array.isArray(arr)) continue;
    for (const h of arr) {
      if (!h?.word) continue;
      const key = `${h.word}→${h.replacement}`;
      const prev = map.get(key);
      if (prev) {
        prev.count += Number(h.count || 1);
      } else {
        map.set(key, {
          word: h.word,
          replacement: h.replacement,
          category: h.category || 'extreme_ad_law',
          count: Number(h.count || 1),
        });
      }
    }
  }
  return [...map.values()];
}

function clampCodePoints(str, maxChars = 20) {
  const chars = [...String(str || '').trim()];
  if (chars.length <= maxChars) return chars.join('');
  return chars.slice(0, maxChars).join('').trim();
}

export function applyForbiddenWordReplacementsToPost(
  post,
  { db = null, org = null, adBrief = null, exemptWords = [], preserveLongTitle = false } = {}
) {
  if (!post || typeof post !== 'object') {
    return { post, replacements: [], replacedCount: 0, titleExceededLimit: false, titleLength: 0 };
  }
  const resolvedBrief = adBrief || post.adBriefSnapshot || null;
  const opts = { db, org, adBrief: resolvedBrief, exemptWords };
  const allHits = [];
  let titleExceededLimit = false;
  let titleLength = [...String(post.title || '').trim()].length;

  if (typeof post.title === 'string' && post.title.trim()) {
    const r = applyForbiddenWordReplacements(post.title, opts);
    if (r.replacedCount > 0) {
      const len = [...String(r.text || '').trim()].length;
      titleLength = len;
      if (preserveLongTitle && len > 20) {
        post.title = String(r.text || '').trim();
        titleExceededLimit = true;
      } else {
        post.title = clampCodePoints(r.text, 20);
        if (len > 20) titleExceededLimit = true;
      }
      allHits.push(r.replacements);
    }
  }

  if (Array.isArray(post.alternativeTitles) && post.alternativeTitles.length > 0) {
    post.alternativeTitles = post.alternativeTitles.map((t) => {
      if (typeof t !== 'string' || !t.trim()) return t;
      const r = applyForbiddenWordReplacements(t, opts);
      if (r.replacedCount > 0) {
        allHits.push(r.replacements);
        return clampCodePoints(r.text, 20);
      }
      return t;
    });
  }

  if (post.commentFlywheel && typeof post.commentFlywheel === 'object') {
    const fw = { ...post.commentFlywheel };
    let fwMut = false;
    if (typeof fw.pinnedComment === 'string' && fw.pinnedComment.trim()) {
      const r = applyForbiddenWordReplacements(fw.pinnedComment, opts);
      if (r.replacedCount > 0) {
        fw.pinnedComment = r.text;
        allHits.push(r.replacements);
        fwMut = true;
      }
    }
    if (Array.isArray(fw.quickReplies)) {
      fw.quickReplies = fw.quickReplies.map((qr) => {
        if (qr && typeof qr === 'object') {
          const nextQr = { ...qr };
          if (typeof nextQr.question === 'string' && nextQr.question.trim()) {
            const rq = applyForbiddenWordReplacements(nextQr.question, opts);
            if (rq.replacedCount > 0) {
              nextQr.question = rq.text;
              allHits.push(rq.replacements);
              fwMut = true;
            }
          }
          if (typeof nextQr.reply === 'string' && nextQr.reply.trim()) {
            const rr = applyForbiddenWordReplacements(nextQr.reply, opts);
            if (rr.replacedCount > 0) {
              nextQr.reply = rr.text;
              allHits.push(rr.replacements);
              fwMut = true;
            }
          }
          return nextQr;
        }
        if (typeof qr !== 'string' || !qr.trim()) return qr;
        const r = applyForbiddenWordReplacements(qr, opts);
        if (r.replacedCount > 0) {
          allHits.push(r.replacements);
          fwMut = true;
          return r.text;
        }
        return qr;
      });
    }
    if (fwMut) post.commentFlywheel = fw;
  }

  if (typeof post.coverHeadline === 'string' && post.coverHeadline.trim()) {
    const r = applyForbiddenWordReplacements(post.coverHeadline, opts);
    if (r.replacedCount > 0) {
      post.coverHeadline = r.text;
      allHits.push(r.replacements);
    }
  }

  if (typeof post.body === 'string' && post.body.trim()) {
    const r = applyForbiddenWordReplacements(post.body, opts);
    if (r.replacedCount > 0) {
      post.body = r.text;
      allHits.push(r.replacements);
    }
  }

  if (post.videoScript && typeof post.videoScript === 'object') {
    const nextScript = { ...post.videoScript };
    let scriptMutated = false;
    if (typeof nextScript.hook3s === 'string' && nextScript.hook3s.trim()) {
      const r = applyForbiddenWordReplacements(nextScript.hook3s, opts);
      if (r.replacedCount > 0) {
        nextScript.hook3s = r.text;
        allHits.push(r.replacements);
        scriptMutated = true;
      }
    }
    if (Array.isArray(nextScript.segments)) {
      nextScript.segments = nextScript.segments.map((seg) => {
        if (!seg || typeof seg !== 'object' || typeof seg.spokenText !== 'string') return seg;
        const r = applyForbiddenWordReplacements(seg.spokenText, opts);
        if (r.replacedCount > 0) {
          allHits.push(r.replacements);
          scriptMutated = true;
          return { ...seg, spokenText: r.text };
        }
        return seg;
      });
    }
    if (typeof nextScript.endingCta === 'string' && nextScript.endingCta.trim()) {
      const r = applyForbiddenWordReplacements(nextScript.endingCta, opts);
      if (r.replacedCount > 0) {
        nextScript.endingCta = r.text;
        allHits.push(r.replacements);
        scriptMutated = true;
      }
    }
    if (scriptMutated) {
      post.videoScript = nextScript;
    }
  }

  const replacements = mergeHitArrays(...allHits);
  const replacedCount = replacements.reduce((s, h) => s + Number(h.count || 1), 0);
  if (replacements.length > 0) {
    post.complianceReplacements = mergeHitArrays(post.complianceReplacements, replacements);
  }
  return { post, replacements, replacedCount, titleExceededLimit, titleLength };
}
