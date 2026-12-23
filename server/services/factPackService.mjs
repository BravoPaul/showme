import { z } from 'zod';
import { isSkincareContext } from './topicEngine.mjs';
import { callChatCompletionWithMeta, extractJsonObject } from './llmService.mjs';
import { sliceChars } from '../utils/ids.mjs';

export const FactPackSchema = z.object({
  domain: z.enum(['skincare', 'general']),
  quantitativeParams: z.array(z.string()).default([]),
  counterIntuitiveTips: z.array(z.string()).default([]),
  safetyBoundaries: z.array(z.string()).default([]),
  productImageUrls: z.array(z.string()).default([]),
  matchedSkuNames: z.array(z.string()).default([]),
  filingCodes: z.array(z.string()).default([]),
  sourceSummary: z.string().default(''),
});

export const SKINCARE_SAFETY_FIREWALL_RULES = [
  {
    id: 'skin_no_hot_towel',
    label: '敏感泛红期禁用热毛巾热敷',
    regex: /(热毛巾|烫敷|热敷).{0,8}(打开毛孔|泛红|敏感|退红|厚敷|分钟|1min)/i,
    advice: '敏感泛红期热敷会加重毛细血管扩张，改为生理盐水或常温纯水湿敷',
    safeReplacement: '用常温生理盐水或纯净水简单湿敷 3 分钟（别拿热毛巾烫脸）',
  },
  {
    id: 'skin_no_occlusive_potent_stack',
    label: '封包厚敷底下禁叠高浓度猛药精华',
    regex: /(厚敷|封包).{0,10}(叠|塞|加).{0,8}(高浓度|猛药|酸类|a醇|精华)/i,
    advice: '封包促渗高浓度活性物易诱发刺激，厚敷前仅保留精简保湿打底',
    safeReplacement: '厚敷前只用简单保湿水打底，别往底下一顿乱塞高浓度活性物',
  },
  {
    id: 'skin_no_sunscreen_no_reapply',
    label: '户外暴晒严禁宣称免补涂',
    regex: /(暴晒|海边|户外|一整天).{0,8}(不用补涂|免补涂|不用补防晒)/i,
    advice: '户外长时间暴晒与擦汗后仍需按时补涂防晒',
    safeReplacement: '户外暴晒出汗几个钟头，该补涂还是得补哈',
  },
  {
    id: 'skin_no_sunscreen_spot_fading',
    label: '防晒霜严禁直接夸大为淡斑/祛痘印精华',
    regex: /防晒.{0,12}(淡斑|祛斑|消除痘印|治疗痘印)/i,
    advice: '防晒产品宜克制表述为“含XX成分辅助匀净肤色”',
    safeReplacement: '防晒主打高倍防护，搭配温和提亮成分顺带匀净肤色',
  },
  {
    id: 'skin_no_pseudoscience_claim',
    label: '禁用医疗级根治/线粒体/促胶原夸大词',
    regex: /(根治皮炎|彻底断根|线粒体.{0,4}供电|促进胶原再生|修护比涂抹更好|营养吃进去越多)/i,
    advice: '改为普通化妆品备案可支撑的温和体感与实测数据描述',
    safeReplacement: '坚持用一阵子肤感更稳、整体状态更匀净',
  },
  {
    id: 'skin_no_sls_in_leaveon',
    label: '底妆/驻留产品误列洁面强表活(SLS/ALS)',
    regex: /(?:月桂醇硫酸酯钠|月桂醇硫酸酯铵|\bSLS\b|\bALS\b)/i,
    requireContextRegex: /(?:粉底|底妆|气垫|面霜|乳液|精华|防晒|素颜霜)/,
    excludeContextRegex: /(?:洁面|洗面奶|洗发水|沐浴露|清洁产品对比)/,
    advice: 'SLS/ALS 属强清洁阴离子表活，常见于洁面/洗发水；底妆与驻留类产品应排查月桂醇聚醚乳化剂、部分长链脂肪酸酯、聚山梨酯等真实高风险项',
    safeReplacement: '部分月桂醇聚醚类乳化剂或长链脂肪酸酯（需结合配方比例与耐受度）',
  },
  {
    id: 'skin_no_fragrance_top5',
    label: '误称香精须看成分表前五位',
    regex: /(?:前[三四五345]位.{0,18}香精|香精.{0,12}前[三四五345]位)/i,
    advice: '香精（parfum）通常排在成分表末尾（<1%），排查香精应扫完整张成分表而不是只看前五位',
    safeReplacement: '排查香精要扫完整张成分表（通常排在末尾），前五位主要看基底水/油脂/保湿体系',
  },
];

const QUANT_REGEXES = [
  /\d+(?:\.\d+)?\s*(?:%|％)\s*(?:[A-Za-z0-9\u4e00-\u9fa5]{1,6})?/g,
  /(?:[A-Za-z\u4e00-\u9fa5]{1,6}\s*)?\d+(?:\.\d+)?\s*(?:%|％)/g,
  /\b\d+(?:\s*[-~～]\s*\d+)?\s*(?:s|sec|秒|mins?|分钟|小时|h|天|周|个月|泵|滴|克|g|ml|mL|毫升|套|款|支|瓶|罐|倍)\b/gi,
  /SPF\s*\d+\+?/gi,
  /PA\+{1,4}/gi,
];

const QUANT_STOP_RE = /(?:只适合|适合|左右|上下|以上|以下|可以|就能|直接|导致|不会|几乎|如果|但是|而且|需要|建议|就是|只有|大概|大约|约含|含约|的|了|和|与|或|是).*$/;

const TIP_SPLIT_RE = /[。\n；;!！]+/;
const TIP_CUE_RE = /(不要|别|严禁|禁叠|不二次|勿|切忌|避免|隔晚|隔一晚|避开|点涂|先少后多|建立耐受|先.{0,4}再|点按勿揉|微湿涂|看不见肤色|耳后试|急性期)/;

export function extractQuantitativeParams(text) {
  const src = String(text || '')
    .replace(
      /(?:[京沪粤浙苏鲁川鄂湘闽皖赣冀豫晋陕甘青琼黑吉辽蒙藏新宁][A-Za-z\u4e00-\u9fa5]?妆网备字\d{8,14}|国妆特字[A-Z0-9]{6,14})/gi,
      ' '
    );
  if (!src.trim()) return [];
  const found = [];
  const seenBarePct = new Set();
  const pushClean = (raw) => {
    let clean = String(raw || '')
      .replace(/^[含是有为约达在用加按配含的，,、。\s]+/, '')
      .replace(/[的，,、。；;：:\s]+$/, '')
      .trim();
    if (/^\d+(?:\.\d+)?\s*[%％]/.test(clean)) {
      clean = clean.replace(QUANT_STOP_RE, '').trim();
    }
    if (!clean) return;
    if (found.includes(clean)) return;
    const pctMatch = /(\d+(?:\.\d+)?\s*[%％])/.exec(clean);
    if (pctMatch) {
      const bare = pctMatch[1].replace(/\s+/g, '');
      const hasName = clean.replace(pctMatch[1], '').trim().length >= 1;
      if (seenBarePct.has(bare)) {
        if (!hasName) return;
        const existingWithSameBare = found.findIndex((f) => f.includes(bare));
        if (existingWithSameBare >= 0) {
          const prevClean = found[existingWithSameBare];
          const prevHasName = prevClean.replace(pctMatch[1], '').trim().length >= 1;
          if (!prevHasName || (clean.length < prevClean.length && !/约|大概|左右/.test(clean))) {
            found[existingWithSameBare] = clean;
          }
          return;
        }
      }
      seenBarePct.add(bare);
    }
    found.push(clean);
  };
  for (const re of QUANT_REGEXES) {
    re.lastIndex = 0;
    const matches = src.match(re) || [];
    for (const m of matches) {
      pushClean(m);
    }
  }
  return found.slice(0, 16);
}

export function extractCounterIntuitiveTips(text) {
  const src = String(text || '');
  if (!src.trim()) return [];
  const tips = [];
  for (const seg of src.split(TIP_SPLIT_RE)) {
    const clean = seg.trim();
    if (clean.length < 6 || clean.length > 48) continue;
    if (TIP_CUE_RE.test(clean) && !tips.includes(clean)) {
      tips.push(clean);
    }
  }
  return tips.slice(0, 8);
}

export function extractFilingCodes(text) {
  const src = String(text || '');
  const codes = [];
  const re =
    /(?:[京沪粤浙苏鲁川鄂湘闽皖赣冀豫晋陕甘青琼黑吉辽蒙藏新宁][A-Za-z\u4e00-\u9fa5]?妆网备字\d{8,14}|国妆特字[A-Z0-9]{6,14})/gi;
  const matches = src.match(re) || [];
  for (const m of matches) {
    const c = m.trim();
    if (c && !codes.includes(c)) codes.push(c);
  }
  return codes.slice(0, 6);
}

export function matchSkuAssetsForTopic({ db, orgId = '', text = '' } = {}) {
  const assets = Array.isArray(db?.skuAssets) ? db.skuAssets : [];
  if (assets.length === 0) return [];
  const hay = String(text || '').toLowerCase();
  if (!hay.trim()) return [];
  return assets.filter((a) => {
    if (!a) return false;
    if (a.orgId && a.orgId !== 'global') {
      if (!orgId || a.orgId !== orgId) return false;
    }
    const prod = String(a.productName || '').trim().toLowerCase();
    const brand = String(a.brandName || '').trim().toLowerCase();
    const aliases = Array.isArray(a.aliases) ? a.aliases : [];
    if (prod && prod.length >= 2 && hay.includes(prod)) return true;
    if (brand && prod && hay.includes(brand) && hay.includes(prod.slice(0, 2))) return true;
    return aliases.some((al) => {
      const k = String(al || '').trim().toLowerCase();
      return k.length >= 2 && hay.includes(k);
    });
  });
}

export function buildFactPack({ topic = null, task = null, creator = null, org = null, db = null } = {}) {
  const domain = isSkincareContext(creator, org) ? 'skincare' : 'general';
  const adBrief = topic?.adBrief || null;
  const submissionText = String(
    task?.submission?.inputText || task?.submission?.asrTranscript || ''
  ).trim();
  const verifiedTopicLines = [topic?.title || '', topic?.summary || '']
    .map((s) => String(s || '').trim())
    .filter((s) => s && !/(?:大概|大约|左右|上下|约\s*\d)/.test(s));
  const topicText = [
    ...verifiedTopicLines,
    adBrief?.brandName || '',
    adBrief?.productName || '',
    ...(Array.isArray(adBrief?.sellingPoints) ? adBrief.sellingPoints : []),
    ...(Array.isArray(adBrief?.quantitativeParams) ? adBrief.quantitativeParams : []),
    ...(Array.isArray(adBrief?.counterIntuitiveTips) ? adBrief.counterIntuitiveTips : []),
    submissionText,
  ]
    .filter(Boolean)
    .join('\n');

  const matchedSkus = matchSkuAssetsForTopic({
    db,
    orgId: creator?.orgId || org?.id || '',
    text: topicText,
  });

  const quantSet = new Set([
    ...(Array.isArray(adBrief?.quantitativeParams) ? adBrief.quantitativeParams : []),
    ...extractQuantitativeParams(topicText),
  ]);
  const tipSet = new Set([
    ...(Array.isArray(adBrief?.counterIntuitiveTips) ? adBrief.counterIntuitiveTips : []),
    ...extractCounterIntuitiveTips(topicText),
  ]);
  const imgSet = new Set(Array.isArray(adBrief?.productImageUrls) ? adBrief.productImageUrls : []);
  const filingSet = new Set(extractFilingCodes(topicText));
  const matchedSkuNames = [];

  for (const sku of matchedSkus) {
    matchedSkuNames.push(
      sku.brandName ? `${sku.brandName} ${sku.productName}`.trim() : sku.productName
    );
    for (const q of sku.quantitativeParams || []) if (q) quantSet.add(String(q).trim());
    for (const t of sku.counterIntuitiveTips || []) if (t) tipSet.add(String(t).trim());
    for (const u of sku.imageUrls || []) if (u) imgSet.add(String(u).trim());
    if (sku.filingCode) filingSet.add(String(sku.filingCode).trim());
  }

  const safetyBoundaries =
    domain === 'skincare'
      ? [
          '敏感泛红期禁用热毛巾热敷',
          '厚敷封包底下禁叠高浓度酸/猛药精华',
          '户外暴晒需按时补涂，普通化妆品禁写医疗级根治词',
        ]
      : ['严格区分客观体验与夸大绝对化宣称'];

  const sourceParts = [];
  if (adBrief?.productName) sourceParts.push(`商单 Brief：${adBrief.productName}`);
  if (matchedSkuNames.length > 0) sourceParts.push(`命中 SKU 库：${matchedSkuNames.join('、')}`);
  if (submissionText) sourceParts.push('已合并博主原声/文字体感');

  return FactPackSchema.parse({
    domain,
    quantitativeParams: [...quantSet].slice(0, 16),
    counterIntuitiveTips: [...tipSet].slice(0, 10),
    safetyBoundaries,
    productImageUrls: [...imgSet].slice(0, 8),
    matchedSkuNames: matchedSkuNames.slice(0, 6),
    filingCodes: [...filingSet].slice(0, 6),
    sourceSummary: sourceParts.join('｜') || '基于选题与通用体验构建',
  });
}

const NEGATION_PREFIX_RE = /(?:不要|别拿|别用|别再|别|禁用|禁叠|禁止|切忌|勿用|勿|避免|不建议|千万别|绝对别|少用|忌用|无需)/;

export function checkDomainSafetyViolations(text, { domain = 'general' } = {}) {
  if (domain !== 'skincare') return [];
  const src = String(text || '');
  if (!src.trim()) return [];
  const violations = [];
  for (const rule of SKINCARE_SAFETY_FIREWALL_RULES) {
    if (rule.requireContextRegex && !rule.requireContextRegex.test(src)) continue;
    if (rule.excludeContextRegex && rule.excludeContextRegex.test(src)) continue;
    const m = rule.regex.exec(src);
    if (!m) continue;
    if (rule.id !== 'skin_no_sls_in_leaveon' && rule.id !== 'skin_no_fragrance_top5') {
      const preWindow = src.slice(Math.max(0, m.index - 10), m.index);
      if (NEGATION_PREFIX_RE.test(preWindow) || /(?:不要|别|禁|勿|避免)/.test(m[0])) {
        continue;
      }
    }
    violations.push({
      ruleId: rule.id,
      label: rule.label,
      snippet: m[0],
      advice: rule.advice,
      safeReplacement: rule.safeReplacement,
    });
  }
  return violations;
}

export async function parseSkuFactsFromRawText(rawText, { llmConfig = null } = {}) {
  const src = String(rawText || '').trim();
  if (!src) {
    return {
      quantitativeParams: [],
      counterIntuitiveTips: [],
      sellingPoints: [],
      filingCode: '',
    };
  }
  const deterministic = {
    quantitativeParams: extractQuantitativeParams(src),
    counterIntuitiveTips: extractCounterIntuitiveTips(src),
    sellingPoints: src
      .split(TIP_SPLIT_RE)
      .map((s) => s.trim())
      .filter((s) => s.length >= 4 && s.length <= 36)
      .slice(0, 5),
    filingCode: extractFilingCodes(src)[0] || '',
  };

  const canUseLlm = Boolean(
    llmConfig?.enabled &&
      (String(llmConfig?.geminiApiKey || '').trim() || String(llmConfig?.apiKey || '').trim())
  );
  if (!canUseLlm) return deterministic;

  try {
    const meta = await callChatCompletionWithMeta(llmConfig, {
      systemPrompt:
        '你是产品事实提取助手。从原文中无损提取定量参数（浓度/秒数/剂量/SPF/时长）、反直觉手法或禁忌提醒、核心卖点及备案号。严禁编造原文不存在的数字。只返回合法 JSON：{"quantitativeParams":[],"counterIntuitiveTips":[],"sellingPoints":[],"filingCode":""}',
      userPrompt: sliceChars(src, 0, 2000),
      temperature: 0.1,
      timeoutMs: 14_000,
      responseFormatJson: true,
    });
    const parsed = meta?.content ? extractJsonObject(meta.content) : null;
    if (!parsed) return deterministic;
    return {
      quantitativeParams: [
        ...new Set([
          ...deterministic.quantitativeParams,
          ...(Array.isArray(parsed.quantitativeParams) ? parsed.quantitativeParams : []),
        ]),
      ]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .slice(0, 16),
      counterIntuitiveTips: [
        ...new Set([
          ...deterministic.counterIntuitiveTips,
          ...(Array.isArray(parsed.counterIntuitiveTips) ? parsed.counterIntuitiveTips : []),
        ]),
      ]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .slice(0, 10),
      sellingPoints: (Array.isArray(parsed.sellingPoints) && parsed.sellingPoints.length > 0
        ? parsed.sellingPoints
        : deterministic.sellingPoints
      )
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .slice(0, 6),
      filingCode: String(parsed.filingCode || deterministic.filingCode || '').trim(),
    };
  } catch {
    return deterministic;
  }
}
