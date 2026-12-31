import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  getExternalSyncIntervalMs,
  getFuxiOutboxDir,
  getHermesOutboxDir,
} from '../env.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import { SECURITY_HEADERS, sendJson } from '../utils/http.mjs';

const MEDIA_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const SHORT_STYLE_LABELS = {
  zhenhuan_memo_review: '备忘录拆解',
  zhenhuan_routine_formula: '搭配公式',
  zhishi_black_banner_review: '顶黑横幅锐评',
  zhishi_black_banner_realshot_review: '顶黑横幅实拍',
  zhishi_red_mid_banner_hit: '中红横幅爆瓜',
  zhishi_qa_longcard: 'Q&A长卡',
  bige_qa_memo: '橙标答疑备忘录',
  ep_red_top_pk: '深红顶条对比',
  ep_yellow_help_seek: '鹅黄求助卡',
  ep_tier_rank_list: '夯到拉排名',
  ep_white_caramel_review: '焦糖棕短评卡',
  zaiye_real_desk_review: '实拍桌面测评',
  zaiye_provocation_poster: '挑衅海报',
  zaiye_quote_card_short: '短句金句卡',
};

export function loadHermesStyleCatalog(hermesOutboxDir) {
  const map = new Map();
  if (!hermesOutboxDir) return map;
  const indexPath = path.join(hermesOutboxDir, 'style-library', 'index.json');
  if (!fs.existsSync(indexPath)) return map;
  const raw = readJsonSafe(indexPath);
  if (!raw || !Array.isArray(raw.styles)) return map;
  for (const s of raw.styles) {
    const id = String(s?.styleId || s?.id || '').trim();
    if (!id) continue;
    map.set(id, {
      styleId: id,
      label: String(s?.label || s?.name || s?.title || '').trim(),
      benchmarkNickname: String(s?.benchmarkNickname || s?.sourceNickname || '').trim(),
    });
  }
  return map;
}

export function formatShortStyleName(styleId, catalogEntry = null) {
  const key = String(styleId || '').trim();
  if (key && SHORT_STYLE_LABELS[key]) return SHORT_STYLE_LABELS[key];
  const rawLabel = String(catalogEntry?.label || '').trim();
  if (rawLabel) {
    const trimmed = rawLabel.replace(/^[^·]+·\s*/, '').trim();
    if (trimmed.length <= 14) return trimmed;
    return `${trimmed.slice(0, 12)}…`;
  }
  return key || '默认风格';
}

const DATE_DIR_RE = /^\d{4}-\d{2}-\d{2}$/;
const VERSION_DIR_RE = /^v\d+$/i;

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}

function normalizeTagToken(raw) {
  const s = String(raw || '')
    .replace(/\[话题\]#/g, '')
    .replace(/^#+/, '')
    .replace(/#+$/, '')
    .trim();
  return s ? `#${s}` : '';
}

function isPureHashtagLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return false;
  // Strip XHS hashtag formats like #xxx[话题]# or #xxx
  const remainder = trimmed
    .replace(/#[^#\s\[]+\[话题\]#|#[^#\s]+/g, '')
    .replace(/\s+/g, '');
  return remainder.length === 0 && trimmed.includes('#');
}

export function parseHermesBodyAndTags(bodyText = '', hashtags = []) {
  const rawLines = String(bodyText || '').replace(/\r\n/g, '\n').split('\n');
  const extractedTags = [];

  // Strip trailing pure hashtag lines (and blank lines right before them)
  let endIdx = rawLines.length;
  while (endIdx > 0) {
    const line = rawLines[endIdx - 1];
    if (!line.trim()) {
      endIdx -= 1;
      continue;
    }
    if (isPureHashtagLine(line)) {
      const matches = line.matchAll(/#([^#\s\[]+)\[话题\]#|#([^#\s]+)/g);
      const found = [];
      for (const m of matches) {
        const tag = m[1] || m[2];
        if (tag) found.push(tag);
      }
      extractedTags.unshift(...found);
      endIdx -= 1;
      continue;
    }
    break;
  }

  const body = rawLines.slice(0, endIdx).join('\n').trim();
  const seen = new Set();
  const tags = [];
  const sourceTags = Array.isArray(hashtags) && hashtags.length > 0 ? hashtags : extractedTags;
  for (const t of sourceTags) {
    const token = normalizeTagToken(t);
    if (!token || seen.has(token)) continue;
    seen.add(token);
    tags.push(token);
  }
  return { body, tags };
}

export function resolveCreatorForExternal(db, bloggerId, bloggerName) {
  const creators = (db.creators || []).filter((c) => c && c.accountType !== 'platform_ai');
  const idStr = String(bloggerId || '').trim();
  const nameStr = String(bloggerName || '').trim();

  if (idStr) {
    const byId = creators.find((c) => c.id === idStr);
    if (byId) {
      return {
        creator: byId,
        creatorId: byId.id,
        orgId: byId.orgId || 'org-individual',
        unmatched: false,
      };
    }
  }
  if (nameStr) {
    const byName = creators.find((c) => String(c.name || '').trim() === nameStr);
    if (byName) {
      return {
        creator: byName,
        creatorId: byName.id,
        orgId: byName.orgId || 'org-individual',
        unmatched: false,
      };
    }
  }
  return {
    creator: null,
    creatorId: idStr || `unknown-${nameStr || 'blogger'}`,
    orgId: 'org-individual',
    unmatched: true,
  };
}

function addUnmatchedBlogger(list, mapSeen, bloggerId, bloggerName) {
  const key = `${String(bloggerId || '').trim()}::${String(bloggerName || '').trim()}`;
  if (mapSeen.has(key)) return;
  mapSeen.add(key);
  list.push({
    bloggerId: String(bloggerId || '').trim(),
    bloggerName: String(bloggerName || '').trim(),
  });
}

function isInsideRoot(rootDir, candidatePath) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(candidatePath);
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(resolvedRoot + path.sep);
}

function normalizeAdRiskReasonList(rawReasons) {
  return Array.isArray(rawReasons) ? rawReasons : [];
}

function buildAdRiskDetails(rawAdRisk = {}, brief = {}) {
  const safeAdRisk = rawAdRisk && typeof rawAdRisk === 'object' ? rawAdRisk : {};
  const rawAdRiskLevel = String(
    safeAdRisk.level || brief.ad_risk_level || brief.adRiskLevel || 'clean'
  )
    .trim()
    .toLowerCase();
  const adRiskLevel =
    rawAdRiskLevel === 'gray_zone' || rawAdRiskLevel === 'hard_ad_rejected'
      ? rawAdRiskLevel
      : 'clean';
  const rawAdRiskScore = Number(brief.ad_risk_score ?? safeAdRisk.score ?? 0);
  const adRiskScore = Number.isFinite(rawAdRiskScore) ? rawAdRiskScore : 0;
  const adRiskReasons = normalizeAdRiskReasonList(
    Array.isArray(brief.ad_risk_reasons) ? brief.ad_risk_reasons : safeAdRisk.reasons
  );
  const rawSignals = safeAdRisk.signals ?? brief.ad_signals ?? brief.adSignals;
  const explicitSignals = Array.isArray(rawSignals)
    ? rawSignals.map((x) => String(x || '').trim()).filter(Boolean)
    : [];
  const reasonSignals = adRiskReasons
    .map((r) => {
      if (typeof r === 'string') return r.trim();
      if (!r || typeof r !== 'object') return '';
      const tag = [r.rule_id, r.dimension]
        .map((x) => String(x || '').trim())
        .filter(Boolean)
        .join('·');
      const detail = String(r.detail || '').trim();
      if (tag && detail) return `${tag}: ${detail}`;
      return tag || detail;
    })
    .filter(Boolean);
  const adSignals = [...new Set([...explicitSignals, ...reasonSignals])];
  const explicitGrayReason = String(
    safeAdRisk.gray_zone_reason ||
      safeAdRisk.reason ||
      brief.gray_zone_reason ||
      brief.grayZoneReason ||
      ''
  ).trim();
  const derivedGrayReason = adRiskReasons
    .map((r) => {
      if (typeof r === 'string') return r.trim();
      if (!r || typeof r !== 'object') return '';
      return String(r.detail || r.rule_id || r.dimension || '').trim();
    })
    .filter(Boolean)
    .join('；');
  const grayZoneReason = explicitGrayReason || derivedGrayReason;
  const requiresManualReview = Boolean(safeAdRisk.requires_manual_review);
  return { adRiskLevel, adRiskScore, adSignals, grayZoneReason, requiresManualReview };
}

export function buildApprovedTopicsFuxiOutboxV3(scopedTopics = [], { date = '', bloggerId = '' } = {}) {
  const fuxiTopics = (Array.isArray(scopedTopics) ? scopedTopics : []).filter(
    (t) => t && t.sourceType === 'fuxi_outbox'
  );
  const bloggerFilter = String(bloggerId || '').trim();
  const bloggerMatched = fuxiTopics.filter(
    (t) => !bloggerFilter || t.creatorId === bloggerFilter || t.fuxiData?.bloggerId === bloggerFilter
  );

  let targetDate = String(date || '').trim();
  if (!targetDate) {
    const v3Dates = bloggerMatched
      .filter((t) => Boolean(t.fuxiData?.rawBriefV3))
      .map((t) => String(t.fuxiData?.outboxDateDir || t.fuxiData?.date || t.topicDateStr || '').trim())
      .filter(Boolean)
      .sort();
    if (v3Dates.length > 0) {
      targetDate = v3Dates[v3Dates.length - 1];
    } else {
      const anyDates = bloggerMatched
        .map((t) => String(t.fuxiData?.outboxDateDir || t.fuxiData?.date || t.topicDateStr || '').trim())
        .filter(Boolean)
        .sort();
      targetDate = anyDates[anyDates.length - 1] || '';
    }
  }

  const candidates = bloggerMatched.filter((t) => {
    const topicDate = String(t.fuxiData?.outboxDateDir || t.fuxiData?.date || t.topicDateStr || '').trim();
    if (targetDate && topicDate !== targetDate) return false;
    const grade = t.humanRating?.grade;
    if (grade !== 'good' && grade !== 'pass') return false;
    if (t.adReviewStatus === 'excluded') return false;
    if (t.isAd === true) return false;
    return true;
  });

  const skippedLegacyTopicIds = [];
  const validEntries = [];
  let envelopeSource = null;

  for (const t of candidates) {
    const rawV3 = t.fuxiData?.rawBriefV3;
    if (!rawV3 || typeof rawV3 !== 'object' || Array.isArray(rawV3)) {
      skippedLegacyTopicIds.push(t.fuxiData?.topicId || t.externalTopicId || t.id);
      continue;
    }
    if (!envelopeSource && t.fuxiData?.outboxEnvelope) {
      envelopeSource = t.fuxiData.outboxEnvelope;
    }
    const cloned = JSON.parse(JSON.stringify(rawV3));
    cloned.schema_version = '3.0';
    if (!cloned.production || typeof cloned.production !== 'object') {
      cloned.production = {};
    }
    cloned.production.priority = t.humanRating?.priorityCode === 'P0' ? 'P0' : 'P1';
    if (t.preferredStyle && t.preferredStyle.styleId) {
      cloned.operator_override = {
        style_id: String(t.preferredStyle.styleId).trim(),
        ...(t.preferredStyle.styleName || t.preferredStyle.shortLabel
          ? { style_name: String(t.preferredStyle.styleName || t.preferredStyle.shortLabel).trim() }
          : {}),
        ...(t.preferredStyle.benchmarkNickname
          ? { benchmark_nickname: String(t.preferredStyle.benchmarkNickname).trim() }
          : {}),
        ...(t.preferredStyle.selectedBy ? { selected_by: String(t.preferredStyle.selectedBy).trim() } : {}),
        ...(t.preferredStyle.selectedAt ? { selected_at: String(t.preferredStyle.selectedAt).trim() } : {}),
      };
    } else {
      delete cloned.operator_override;
    }
    validEntries.push({
      priorityRank: cloned.production.priority === 'P0' ? 0 : 1,
      topicId: String(cloned.topic_id || ''),
      brief: cloned,
    });
  }

  validEntries.sort((a, b) => {
    if (a.priorityRank !== b.priorityRank) return a.priorityRank - b.priorityRank;
    return a.topicId.localeCompare(b.topicId);
  });

  const briefs = validEntries.map((e) => e.brief);
  const outbox = {
    schema_version: '3.0',
    generatedAt: new Date().toISOString(),
    date: targetDate || '',
    engineVersion: String(envelopeSource?.engineVersion || 'fuxi-v3.0 / showme-approved'),
    vertical: String(envelopeSource?.vertical || 'skincare'),
    format: 'image_text',
    commercialMode: 'organic_only',
    qaPassed: true,
    passedGates: String(envelopeSource?.passedGates || '12/12'),
    totalBriefs: briefs.length,
    briefs,
  };

  return {
    outbox,
    approvedCount: briefs.length,
    skippedLegacyTopicIds,
  };
}

export function syncFuxiOutbox(db, fuxiDir = getFuxiOutboxDir()) {
  const stats = {
    datesScanned: 0,
    topicsImported: 0,
    topicsUpdated: 0,
    topicsPruned: 0,
    qaSkippedDates: [],
    syncedGeneratedAtByDate: { ...(db.externalSyncMeta?.fuxi?.syncedGeneratedAtByDate || {}) },
    unmatchedBloggers: [],
    mutated: false,
  };
  if (!fuxiDir || !fs.existsSync(fuxiDir)) {
    return stats;
  }
  if (!Array.isArray(db.contentTopics)) db.contentTopics = [];

  const nowLabel = getBeijingNow().label;
  const existingById = new Map(db.contentTopics.map((t) => [t.id, t]));
  const unmatchedSeen = new Set();

  let entries = [];
  try {
    entries = fs
      .readdirSync(fuxiDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && DATE_DIR_RE.test(d.name))
      .map((d) => d.name)
      .sort();
  } catch {
    return stats;
  }

  for (const dateDirName of entries) {
    const briefsPath = path.join(fuxiDir, dateDirName, 'topics-briefs.json');
    if (!fs.existsSync(briefsPath)) continue;
    const raw = readJsonSafe(briefsPath);
    if (
      !raw ||
      typeof raw !== 'object' ||
      Array.isArray(raw) ||
      raw.qaPassed !== true ||
      !Array.isArray(raw.briefs)
    ) {
      stats.qaSkippedDates.push(dateDirName);
      continue;
    }
    const briefs = raw.briefs;
    const generatedAt = typeof raw.generatedAt === 'string' ? raw.generatedAt.trim() : '';
    const prevGeneratedAt = stats.syncedGeneratedAtByDate[dateDirName];
    const seenTopicIdsForDate = new Set();
    stats.datesScanned += 1;

    for (const brief of briefs) {
      if (!brief || typeof brief !== 'object' || !brief.topic_id) continue;
      const isV3 =
        raw.schema_version === '3.0' ||
        brief.schema_version === '3.0' ||
        Boolean(
          brief.production &&
            typeof brief.production === 'object' &&
            brief.topic_and_hook &&
            typeof brief.topic_and_hook === 'object' &&
            brief.product_and_ammo &&
            typeof brief.product_and_ammo === 'object'
        );
      const extTopicId = String(brief.topic_id).trim();
      const topicId = `fuxi-${extTopicId}`;
      seenTopicIdsForDate.add(topicId);

      const bloggerIdRaw = isV3 ? brief.production?.blogger_id : brief.blogger_id;
      const bloggerNameRaw = isV3 ? brief.production?.blogger_name : brief.blogger_name;
      const matched = resolveCreatorForExternal(db, bloggerIdRaw, bloggerNameRaw);
      if (matched.unmatched) {
        addUnmatchedBlogger(stats.unmatchedBloggers, unmatchedSeen, bloggerIdRaw, bloggerNameRaw);
      }

      const rawAdRisk = isV3 ? brief.audit_meta?.ad_risk : brief.ad_risk;
      const {
        adRiskLevel,
        adRiskScore,
        adSignals,
        grayZoneReason,
        requiresManualReview,
      } = buildAdRiskDetails(rawAdRisk, brief);

      const briefDate = String((isV3 ? brief.production?.date : brief.date) || dateDirName).trim();
      const trackId = String(
        (isV3 ? brief.production?.track_id : brief.track_id || brief.trackId) || ''
      ).trim();
      const briefPriority = String((isV3 ? brief.production?.priority : brief.priority) || '').trim();
      const slotRole = isV3 ? String(brief.production?.slot_role || '').trim() : '';
      const rawEffectiveKeywords = isV3
        ? brief.production?.effective_keywords
        : (brief.effective_keywords ?? brief.effectiveKeywords);
      const effectiveKeywords = Array.isArray(rawEffectiveKeywords)
        ? rawEffectiveKeywords.map((x) => String(x || '').trim()).filter(Boolean)
        : [];
      const dynamicKeywordsUsed =
        isV3 && Array.isArray(brief.production?.dynamic_keywords_used)
          ? brief.production.dynamic_keywords_used.map((x) => String(x || '').trim()).filter(Boolean)
          : [];
      const rawAssetCompleteness = isV3
        ? null
        : (brief.asset_completeness ?? brief.assetCompleteness ?? null);
      const assetCompleteness =
        rawAssetCompleteness && typeof rawAssetCompleteness === 'object'
          ? rawAssetCompleteness
          : rawAssetCompleteness !== null && rawAssetCompleteness !== undefined && String(rawAssetCompleteness).trim()
            ? String(rawAssetCompleteness).trim()
            : null;

      const titleDirectionsRaw = isV3 ? brief.topic_and_hook?.title_directions : brief.title_directions;
      const titleDirections = Array.isArray(titleDirectionsRaw)
        ? titleDirectionsRaw.map((x) => String(x || '').trim()).filter(Boolean)
        : [];
      const angleStance = String((isV3 ? brief.topic_and_hook?.angle_stance : brief.angle_stance) || '').trim();
      const coreAngle = String((isV3 ? brief.topic_and_hook?.core_angle : brief.core_angle) || '').trim();
      const coreThesis = String((isV3 ? brief.topic_and_hook?.core_thesis : brief.core_thesis) || '').trim();
      const searchCoreQuery = String(
        (isV3 ? brief.topic_and_hook?.search_core_query : brief.search_core_query) || ''
      ).trim();
      const mixBucket = String((isV3 ? brief.topic_and_hook?.mix_bucket : brief.mix_bucket) || '').trim();
      const contentArchetype = isV3 ? String(brief.topic_and_hook?.content_archetype || '').trim() : '';
      const interactionGoal = isV3 ? String(brief.topic_and_hook?.interaction_goal || '').trim() : '';
      const rawCtrHook = isV3 ? brief.topic_and_hook?.ctr_hook : null;
      const ctrHook =
        rawCtrHook && typeof rawCtrHook === 'object' && String(rawCtrHook.core_hook || '').trim()
          ? {
              triggerType: String(rawCtrHook.trigger_type || '').trim(),
              coreHook: String(rawCtrHook.core_hook || '').trim(),
              subHook: String(rawCtrHook.sub_hook || '').trim(),
              mustShowEntities: Array.isArray(rawCtrHook.must_show_entities)
                ? rawCtrHook.must_show_entities.map((x) => String(x || '').trim()).filter(Boolean)
                : [],
              noFaceAdapted: Boolean(rawCtrHook.no_face_adapted),
              sourceHookPattern: String(rawCtrHook.source_hook_pattern || '').trim(),
            }
          : null;

      const primarySkuId = String(
        (isV3 ? brief.product_and_ammo?.primary_sku?.sku_id : brief.primary_sku_id) || ''
      ).trim();
      const primarySkuName = String(
        (isV3 ? brief.product_and_ammo?.primary_sku?.name : brief.primary_sku_name) || ''
      ).trim();
      const rawSecondarySkus = isV3 ? brief.product_and_ammo?.secondary_skus : brief.secondary_skus;
      const secondarySkuItems =
        isV3 && Array.isArray(rawSecondarySkus)
          ? rawSecondarySkus
              .filter((s) => s && typeof s === 'object' && String(s.name || '').trim())
              .map((s) => ({
                skuId: s.sku_id === null || s.sku_id === undefined || String(s.sku_id).trim() === ''
                  ? null
                  : String(s.sku_id).trim(),
                name: String(s.name || '').trim(),
                role: String(s.role || '').trim(),
              }))
          : [];
      const secondarySkus = isV3
        ? secondarySkuItems.map((item) => item.name)
        : Array.isArray(rawSecondarySkus)
          ? rawSecondarySkus.map((x) => String(x || '').trim()).filter(Boolean)
          : [];

      const rawBenchmarkRefs = isV3
        ? brief.product_and_ammo?.ammo_pack?.benchmark_refs
        : brief.ammo_pack?.benchmark_refs;
      const vbsTotalRaw = isV3 ? Number(brief.audit_meta?.vbs_v3?.total) : NaN;
      const vbsTotal = Number.isFinite(vbsTotalRaw) ? vbsTotalRaw : null;
      const rawBriefV3 = isV3 ? JSON.parse(JSON.stringify(brief)) : null;
      const outboxEnvelope = isV3
        ? {
            engineVersion: String(raw.engineVersion || 'fuxi-v3.0'),
            vertical: String(raw.vertical || 'skincare'),
            format: String(raw.format || 'image_text'),
            commercialMode: String(raw.commercialMode || 'organic_only'),
            passedGates: String(raw.passedGates || '12/12'),
            generatedAt,
          }
        : null;

      const fuxiData = {
        schemaVersion: isV3 ? '3.0' : '2.0',
        topicId: extTopicId,
        date: briefDate,
        outboxDateDir: dateDirName,
        bloggerId: String(bloggerIdRaw || '').trim(),
        bloggerName: String(bloggerNameRaw || '').trim(),
        ...(trackId ? { trackId } : {}),
        ...(briefPriority ? { priority: briefPriority } : {}),
        ...(slotRole ? { slotRole } : {}),
        ...(effectiveKeywords.length > 0 ? { effectiveKeywords } : {}),
        ...(dynamicKeywordsUsed.length > 0 ? { dynamicKeywordsUsed } : {}),
        ...(assetCompleteness !== null ? { assetCompleteness } : {}),
        adRiskLevel,
        adRiskScore,
        adSignals,
        ...(grayZoneReason ? { grayZoneReason } : {}),
        ...(isV3 ? { requiresManualReview } : {}),
        ...(contentArchetype ? { contentArchetype } : {}),
        ...(interactionGoal ? { interactionGoal } : {}),
        ...(coreThesis ? { coreThesis } : {}),
        ...(ctrHook ? { ctrHook } : {}),
        ...(vbsTotal !== null ? { vbsTotal } : {}),
        titleDirections,
        angleStance,
        coreAngle,
        primarySkuId,
        primarySkuName,
        secondarySkus,
        ...(secondarySkuItems.length > 0 ? { secondarySkuItems } : {}),
        searchCoreQuery,
        benchmarkRefs: Array.isArray(rawBenchmarkRefs)
          ? rawBenchmarkRefs
              .filter((r) => r && typeof r === 'object')
              .map((r) => ({
                evId: String(r.ev_id || '').trim(),
                title: String(r.title || '').trim(),
                noteUrl: String(r.note_url || '').trim(),
                likes: Number(r.likes || 0),
                slr:
                  r.slr === null ||
                  r.slr === undefined ||
                  r.slr === '' ||
                  !Number.isFinite(Number(r.slr))
                    ? null
                    : Number(r.slr),
                whyRef: String(r.why_ref || '').trim(),
              }))
          : [],
        ...(rawBriefV3 ? { rawBriefV3 } : {}),
        ...(outboxEnvelope ? { outboxEnvelope } : {}),
      };

      const existing = existingById.get(topicId);
      const nextTitle = fuxiData.titleDirections[0] || fuxiData.coreAngle || extTopicId;
      const nextSummary = fuxiData.angleStance || fuxiData.coreAngle || '';

      if (!existing) {
        const record = {
          id: topicId,
          externalTopicId: extTopicId,
          sourceType: 'fuxi_outbox',
          orgId: matched.orgId,
          creatorId: matched.creatorId,
          bloggerName: fuxiData.bloggerName || matched.creator?.name || '',
          topicDateStr: fuxiData.date,
          title: nextTitle,
          summary: nextSummary,
          angleType: mixBucket || 'fuxi',
          status: 'candidate',
          priority: briefPriority || 'normal',
          trackId,
          effectiveKeywords,
          assetCompleteness,
          adRiskLevel,
          adRiskScore,
          adSignals,
          grayZoneReason,
          adReviewStatus: adRiskLevel === 'gray_zone' ? 'pending' : undefined,
          isAd: adRiskLevel === 'hard_ad_rejected',
          fuxiData,
          humanRating: null,
          createdAt: nowLabel,
          updatedAt: nowLabel,
        };
        db.contentTopics.push(record);
        existingById.set(topicId, record);
        stats.topicsImported += 1;
        stats.mutated = true;
      } else {
        const prevSig = JSON.stringify({
          orgId: existing.orgId,
          creatorId: existing.creatorId,
          bloggerName: existing.bloggerName,
          topicDateStr: existing.topicDateStr,
          title: existing.title,
          summary: existing.summary,
          priority: existing.priority,
          trackId: existing.trackId || '',
          adRiskLevel: existing.adRiskLevel || 'clean',
          adRiskScore: Number(existing.adRiskScore || 0),
          adSignals: existing.adSignals || [],
          grayZoneReason: existing.grayZoneReason || '',
          effectiveKeywords: existing.effectiveKeywords || [],
          assetCompleteness: existing.assetCompleteness ?? null,
          schemaVersion: existing.fuxiData?.schemaVersion || '2.0',
          hasRawBriefV3: Boolean(existing.fuxiData?.rawBriefV3),
          fuxiData: existing.fuxiData,
        });
        const nextSig = JSON.stringify({
          orgId: matched.orgId,
          creatorId: matched.creatorId,
          bloggerName: fuxiData.bloggerName || matched.creator?.name || '',
          topicDateStr: fuxiData.date,
          title: nextTitle,
          summary: nextSummary,
          priority: briefPriority || existing.priority || 'normal',
          trackId,
          adRiskLevel,
          adRiskScore,
          adSignals,
          grayZoneReason,
          effectiveKeywords,
          assetCompleteness,
          schemaVersion: fuxiData.schemaVersion,
          hasRawBriefV3: Boolean(fuxiData.rawBriefV3),
          fuxiData,
        });
        if (prevSig !== nextSig) {
          existing.externalTopicId = extTopicId;
          existing.sourceType = 'fuxi_outbox';
          existing.orgId = matched.orgId;
          existing.creatorId = matched.creatorId;
          existing.bloggerName = fuxiData.bloggerName || matched.creator?.name || '';
          existing.topicDateStr = fuxiData.date;
          existing.title = nextTitle;
          existing.summary = nextSummary;
          existing.angleType = mixBucket || existing.angleType || 'fuxi';
          existing.priority = briefPriority || existing.priority || 'normal';
          existing.trackId = trackId;
          existing.effectiveKeywords = effectiveKeywords;
          existing.assetCompleteness = assetCompleteness;
          existing.adRiskLevel = adRiskLevel;
          existing.adRiskScore = adRiskScore;
          existing.adSignals = adSignals;
          existing.grayZoneReason = grayZoneReason;
          if (!existing.adReviewStatus && adRiskLevel === 'gray_zone') {
            existing.adReviewStatus = 'pending';
          }
          existing.fuxiData = fuxiData;
          existing.updatedAt = nowLabel;
          // Preserve humanRating, adReviewStatus, approvedAt, and createdAt strictly
          stats.topicsUpdated += 1;
          stats.mutated = true;
        }
      }
    }

    // Prune stale fuxi_outbox topics removed in a same-day rerun
    for (let i = db.contentTopics.length - 1; i >= 0; i -= 1) {
      const t = db.contentTopics[i];
      if (
        t &&
        t.sourceType === 'fuxi_outbox' &&
        (t.fuxiData?.outboxDateDir || t.topicDateStr) === dateDirName &&
        !seenTopicIdsForDate.has(t.id)
      ) {
        db.contentTopics.splice(i, 1);
        existingById.delete(t.id);
        stats.topicsPruned += 1;
        stats.mutated = true;
      }
    }

    if (prevGeneratedAt !== generatedAt) {
      stats.syncedGeneratedAtByDate[dateDirName] = generatedAt;
      stats.mutated = true;
    }
  }

  return stats;
}

function collectHermesBatches(hermesDir) {
  const byBatchId = new Map();
  const revokedBatchIds = new Set();
  const revokedMeta = new Map();

  // 1. Read index.json (track explicitly revoked batches so disk fallback never re-adds them)
  const indexPath = path.join(hermesDir, 'index.json');
  if (fs.existsSync(indexPath)) {
    const indexJson = readJsonSafe(indexPath);
    const batches = Array.isArray(indexJson?.batches) ? indexJson.batches : [];
    for (const b of batches) {
      if (!b) continue;
      const batchId = String(b.batchId || `${b.publishDate || ''}/${b.versionTag || ''}`).trim();
      if (!batchId) continue;
      if (b.status === 'revoked') {
        byBatchId.delete(batchId);
        revokedBatchIds.add(batchId);
        revokedMeta.set(batchId, {
          contentSha256: String(b.contentSha256 || '').trim(),
        });
        continue;
      }
      if (!b.manifestPath) continue;
      const manifestFullPath = path.join(hermesDir, b.manifestPath);
      if (!isInsideRoot(hermesDir, manifestFullPath) || !fs.existsSync(manifestFullPath)) continue;
      byBatchId.set(batchId, {
        batchId,
        status: String(b.status || 'active').trim(),
        contentSha256: String(b.contentSha256 || '').trim(),
        manifestPath: b.manifestPath,
        manifestFullPath,
      });
    }
  }

  // 2. Also scan <YYYY-MM-DD>/v<N>/manifest.json directly in case index.json was not updated
  try {
    const dateDirs = fs
      .readdirSync(hermesDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && DATE_DIR_RE.test(d.name))
      .map((d) => d.name)
      .sort();
    for (const dName of dateDirs) {
      const dPath = path.join(hermesDir, dName);
      const verDirs = fs
        .readdirSync(dPath, { withFileTypes: true })
        .filter((d) => d.isDirectory() && VERSION_DIR_RE.test(d.name))
        .map((d) => d.name)
        .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
      for (const vName of verDirs) {
        const batchId = `${dName}/${vName}`;
        if (byBatchId.has(batchId) || revokedBatchIds.has(batchId)) continue;
        const manifestFullPath = path.join(dPath, vName, 'manifest.json');
        if (!fs.existsSync(manifestFullPath)) continue;
        byBatchId.set(batchId, {
          batchId,
          status: 'active',
          contentSha256: '',
          manifestPath: path.posix.join(dName, vName, 'manifest.json'),
          manifestFullPath,
        });
      }
    }
  } catch {
    // ignore scan errors
  }

  return {
    batches: [...byBatchId.values()].sort((a, b) => a.batchId.localeCompare(b.batchId)),
    revokedBatchIds,
    revokedMeta,
  };
}

function compareBatchIdsDesc(a = '', b = '') {
  const parse = (raw) => {
    const s = String(raw || '').trim();
    const m = /^(\d{4}-\d{2}-\d{2})\/v(\d+)$/i.exec(s);
    if (!m) return { date: s, ver: -1, raw: s };
    return { date: m[1], ver: Number(m[2]), raw: s };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa.date !== pb.date) return pb.date.localeCompare(pa.date);
  if (pa.ver !== pb.ver) return pb.ver - pa.ver;
  return pb.raw.localeCompare(pa.raw);
}

export function findPreGeneratedPostsForTopic(db, topic) {
  if (!db || !topic) return { latestPosts: [], allPosts: [] };
  const tid = String(topic.id || '').trim();
  const extId = String(topic.externalTopicId || topic.fuxiData?.topicId || '').trim();
  const matched = (db.xhsPosts || []).filter((p) => {
    if (!p || p.sourceType !== 'hermes_outbox') return false;
    if (p.hermesMeta?.batchStatus === 'revoked') return false;
    if (tid && p.topicId === tid) return true;
    if (extId && (p.externalTopicId === extId || p.hermesMeta?.topicId === extId)) return true;
    return false;
  });
  if (matched.length === 0) return { latestPosts: [], allPosts: [] };
  matched.sort((a, b) => {
    const ba = String(a.hermesMeta?.batchId || '');
    const bb = String(b.hermesMeta?.batchId || '');
    if (ba !== bb) return compareBatchIdsDesc(ba, bb);
    return String(a.hermesMeta?.variantRole || a.hermesMeta?.noteId || a.id).localeCompare(
      String(b.hermesMeta?.variantRole || b.hermesMeta?.noteId || b.id)
    );
  });
  const latestBatchId = String(matched[0].hermesMeta?.batchId || '');
  const latestPosts = latestBatchId
    ? matched.filter((p) => String(p.hermesMeta?.batchId || '') === latestBatchId)
    : matched;
  return { latestPosts, allPosts: matched };
}

function topicAdCleanlinessRank(topic) {
  const level = String(topic?.adRiskLevel || topic?.fuxiData?.adRiskLevel || 'clean').toLowerCase();
  if (level === 'clean' || level === '') return 0;
  if (level === 'gray_zone') return 1;
  return 2;
}

function topicPriorityRank(topic) {
  const p = String(topic?.fuxiData?.priority || topic?.priority || '').trim().toUpperCase();
  if (p === 'P0') return 0;
  if (p === 'P1') return 1;
  if (p === 'P2') return 2;
  return 3;
}

function topicVbsScore(topic) {
  const raw = topic?.fuxiData?.vbsTotal;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : -1;
}

export function resolveTopicTop1Meta(db, topic) {
  if (!db || !topic) return null;
  const dateStr = String(topic.fuxiData?.date || topic.topicDateStr || '').trim();
  const creatorId = String(topic.creatorId || topic.fuxiData?.bloggerId || '').trim();
  const groupTopics = (db.contentTopics || []).filter((t) => {
    if (!t || t.sourceType !== 'fuxi_outbox') return false;
    const td = String(t.fuxiData?.date || t.topicDateStr || '').trim();
    const tc = String(t.creatorId || t.fuxiData?.bloggerId || '').trim();
    return td === dateStr && tc === creatorId;
  });
  const pool = groupTopics.length > 0 ? groupTopics : [topic];
  const explicitTop1 = pool.find((t) => /-01$/i.test(String(t.externalTopicId || t.id || '').trim()));
  const ordered = [...pool].sort((a, b) => {
    const aIs01 = /-01$/i.test(String(a.externalTopicId || a.id || '').trim()) ? 0 : 1;
    const bIs01 = /-01$/i.test(String(b.externalTopicId || b.id || '').trim()) ? 0 : 1;
    if (explicitTop1 && aIs01 !== bIs01) return aIs01 - bIs01;
    const adDiff = topicAdCleanlinessRank(a) - topicAdCleanlinessRank(b);
    if (adDiff !== 0) return adDiff;
    const pDiff = topicPriorityRank(a) - topicPriorityRank(b);
    if (pDiff !== 0) return pDiff;
    const vDiff = topicVbsScore(b) - topicVbsScore(a);
    if (vDiff !== 0) return vDiff;
    return String(a.externalTopicId || a.id).localeCompare(String(b.externalTopicId || b.id));
  });
  const top1TopicId = ordered[0]?.id || topic.id;
  const topicRank = Math.max(1, ordered.findIndex((t) => t.id === topic.id) + 1);
  const preGen = findPreGeneratedPostsForTopic(db, topic);
  const hasPreGeneratedNote = preGen.latestPosts.length > 0;
  const isTop1 = topic.id === top1TopicId;
  const waitNotice =
    !hasPreGeneratedNote && !isTop1
      ? '当前选择的不是 Top 1 选题，非 Top 1 的笔记生成可能需要时间，请耐心等待。'
      : '';
  return {
    isTop1,
    topicRank,
    totalInGroup: ordered.length,
    top1TopicId,
    hasPreGeneratedNote,
    preGeneratedCount: preGen.latestPosts.length,
    waitNotice,
  };
}

function completePendingRegenRequestsForSyncedNote(db, {
  postId,
  topicId,
  extTopicId,
  creatorId,
  batchId,
  extNoteId,
  actualNoteSha,
  nowLabel,
}) {
  if (!Array.isArray(db.regenerationQueue) || db.regenerationQueue.length === 0) return false;
  let completedAny = false;
  for (const item of db.regenerationQueue) {
    if (!item || (item.status !== 'pending' && item.status !== 'running')) continue;
    const matchesTarget =
      item.postId === postId ||
      (topicId && item.topicId === topicId) ||
      (extTopicId && item.externalTopicId === extTopicId && item.creatorId === creatorId);
    if (!matchesTarget) continue;
    const isDifferentContent =
      item.previousNoteJsonSha256 !== actualNoteSha ||
      item.previousBatchId !== batchId ||
      item.previousNoteId !== extNoteId;
    if (!isDifferentContent) continue;
    item.status = 'completed';
    item.stage = 'completed';
    item.progress = 100;
    item.progressMessage = '新版本已生成并同步完成';
    item.completedAt = nowLabel;
    item.updatedAt = nowLabel;
    item.completedByNoteId = extNoteId;
    item.completedByBatchId = batchId;
    item.completedByPostId = postId;
    completedAny = true;

    const oldPost = (db.xhsPosts || []).find((p) => p && p.id === item.postId);
    if (oldPost) {
      if (oldPost.regenerationRequest?.requestId === item.requestId) {
        oldPost.regenerationRequest = { ...item };
      }
      if (Array.isArray(oldPost.regenerationHistory)) {
        const hIdx = oldPost.regenerationHistory.findIndex((h) => h && h.requestId === item.requestId);
        if (hIdx >= 0) oldPost.regenerationHistory[hIdx] = { ...item };
      }
      oldPost.updatedAt = nowLabel;
    }
  }
  return completedAny;
}

export function syncHermesOutbox(db, hermesDir = getHermesOutboxDir()) {
  const stats = {
    batchesScanned: 0,
    notesImported: 0,
    notesUpdated: 0,
    revokedRemoved: 0,
    skippedDeleted: 0,
    shaErrors: [],
    syncedBatches: { ...(db.externalSyncMeta?.hermes?.syncedBatches || {}) },
    unmatchedBloggers: [],
    mutated: false,
  };
  if (!hermesDir || !fs.existsSync(hermesDir)) {
    return stats;
  }
  if (!Array.isArray(db.xhsPosts)) db.xhsPosts = [];
  if (!Array.isArray(db.deletedHermesNoteIds)) db.deletedHermesNoteIds = [];

  const nowLabel = getBeijingNow().label;
  const deletedSet = new Set(db.deletedHermesNoteIds.map((x) => String(x || '').trim()));
  const existingById = new Map(db.xhsPosts.map((p) => [p.id, p]));
  const unmatchedSeen = new Set();

  const { batches, revokedBatchIds, revokedMeta } = collectHermesBatches(hermesDir);
  const styleCatalog = loadHermesStyleCatalog(hermesDir);

  if (revokedBatchIds.size > 0) {
    for (const revId of revokedBatchIds) {
      const prevRev = stats.syncedBatches[revId];
      const nextRev = {
        contentSha256: revokedMeta.get(revId)?.contentSha256 || prevRev?.contentSha256 || '',
        status: 'revoked',
        hadErrors: false,
        hasUnmatched: false,
      };
      if (JSON.stringify(prevRev || null) !== JSON.stringify(nextRev)) {
        stats.syncedBatches[revId] = nextRev;
        stats.mutated = true;
      }
    }
    for (let i = db.xhsPosts.length - 1; i >= 0; i -= 1) {
      const p = db.xhsPosts[i];
      if (!p || p.sourceType !== 'hermes_outbox' || !revokedBatchIds.has(p.hermesMeta?.batchId)) {
        continue;
      }
      if (p.publishStatus === 'pending_confirm') {
        db.xhsPosts.splice(i, 1);
        existingById.delete(p.id);
        stats.revokedRemoved += 1;
        stats.mutated = true;
      } else if (p.hermesMeta.batchStatus !== 'revoked') {
        p.hermesMeta.batchStatus = 'revoked';
        p.updatedAt = nowLabel;
        stats.notesUpdated += 1;
        stats.mutated = true;
      }
    }
  }

  for (const batchInfo of batches) {
    const manifest = readJsonSafe(batchInfo.manifestFullPath);
    if (!manifest || !Array.isArray(manifest.notes)) continue;

    if (manifest.schemaVersion !== undefined && !String(manifest.schemaVersion).startsWith('1.')) {
      stats.shaErrors.push({
        batchId: batchInfo.batchId,
        noteId: '*',
        file: batchInfo.manifestPath,
        reason: `unsupported_schema_version:${manifest.schemaVersion}`,
      });
      continue;
    }

    stats.batchesScanned += 1;

    const batchDir = path.dirname(batchInfo.manifestFullPath);
    const publishDate = String(manifest.publishDate || batchInfo.batchId.split('/')[0] || '').trim();
    const versionTag = String(manifest.versionTag || batchInfo.batchId.split('/')[1] || 'v1').trim();
    const batchId = String(manifest.batchId || `${publishDate}/${versionTag}`).trim();
    const runTag = String(manifest.runTag || '').trim();
    const generatedDate = String(manifest.generatedDate || '').trim();
    const batchContentSha = String(manifest.contentSha256 || batchInfo.contentSha256 || '').trim();

    // Batch-level idempotency fast-skip per Hermes contract (batchId, contentSha256, status)
    const prevBatch = stats.syncedBatches[batchId];
    if (
      batchContentSha &&
      prevBatch &&
      prevBatch.contentSha256 === batchContentSha &&
      prevBatch.status === batchInfo.status &&
      !prevBatch.hadErrors &&
      !prevBatch.hasUnmatched
    ) {
      let allAccounted = true;
      let skippedDuringCheck = 0;
      for (const noteEntry of manifest.notes) {
        if (!noteEntry || !noteEntry.noteId || !noteEntry.noteJsonPath) continue;
        const extNoteId = String(noteEntry.noteId).trim();
        const externalNoteKey = `${batchId}::${extNoteId}`;
        if (deletedSet.has(externalNoteKey) || deletedSet.has(extNoteId)) {
          skippedDuringCheck += 1;
          continue;
        }
        const postId = `hermes-${publishDate}-${versionTag}-${extNoteId}`;
        const existingForCheck = existingById.get(postId);
        if (!existingForCheck) {
          allAccounted = false;
          break;
        }
        const expectedSubVar = String(
          noteEntry.subVariant || noteEntry.hookType || existingForCheck.hermesMeta?.subVariant || ''
        ).trim();
        if (
          expectedSubVar &&
          (!existingForCheck.hermesMeta?.subVariant || !existingForCheck.hermesMeta?.styleLabel)
        ) {
          allAccounted = false;
          break;
        }
      }
      if (allAccounted) {
        stats.skippedDeleted += skippedDuringCheck;
        continue;
      }
    }

    let batchHadErrors = false;
    let batchHasUnmatched = false;

    for (const noteEntry of manifest.notes) {
      if (!noteEntry || !noteEntry.noteId || !noteEntry.noteJsonPath) continue;
      const extNoteId = String(noteEntry.noteId).trim();
      const externalNoteKey = `${batchId}::${extNoteId}`;
      if (deletedSet.has(externalNoteKey) || deletedSet.has(extNoteId)) {
        stats.skippedDeleted += 1;
        continue;
      }

      const postId = `hermes-${publishDate}-${versionTag}-${extNoteId}`;
      const existing = existingById.get(postId);

      // Fast path: if already imported and sha unchanged, check creator rebind & batchStatus
      if (
        existing &&
        existing.hermesMeta?.noteJsonSha256 &&
        noteEntry.noteJsonSha256 &&
        existing.hermesMeta.noteJsonSha256 === noteEntry.noteJsonSha256
      ) {
        const currentMatched =
          existing.publishStatus === 'pending_confirm'
            ? resolveCreatorForExternal(
                db,
                existing.hermesMeta?.bloggerId || noteEntry.bloggerId,
                existing.hermesMeta?.bloggerName || noteEntry.bloggerName
              )
            : null;
        if (currentMatched?.unmatched) {
          batchHasUnmatched = true;
          addUnmatchedBlogger(
            stats.unmatchedBloggers,
            unmatchedSeen,
            existing.hermesMeta?.bloggerId || noteEntry.bloggerId,
            existing.hermesMeta?.bloggerName || noteEntry.bloggerName
          );
        }
        const rebindNeeded = Boolean(
          currentMatched &&
            !currentMatched.unmatched &&
            (existing.creatorId !== currentMatched.creatorId || existing.orgId !== currentMatched.orgId)
        );
        const fastSubVar = String(
          existing.hermesMeta?.subVariant || noteEntry.subVariant || noteEntry.hookType || ''
        ).trim();
        const fastCatEntry = fastSubVar ? styleCatalog.get(fastSubVar) || null : null;
        const fastStyleLabel = fastSubVar ? formatShortStyleName(fastSubVar, fastCatEntry) : '';
        const fastBmNick = String(fastCatEntry?.benchmarkNickname || '').trim();
        const styleEnrichNeeded = Boolean(
          (fastSubVar && !existing.hermesMeta?.subVariant) ||
            (fastStyleLabel && existing.hermesMeta?.styleLabel !== fastStyleLabel) ||
            (fastBmNick && existing.hermesMeta?.benchmarkNickname !== fastBmNick)
        );
        if (existing.hermesMeta.batchStatus !== batchInfo.status || rebindNeeded || styleEnrichNeeded) {
          if (rebindNeeded) {
            existing.creatorId = currentMatched.creatorId;
            existing.orgId = currentMatched.orgId;
          }
          existing.hermesMeta.batchStatus = batchInfo.status;
          if (fastSubVar) existing.hermesMeta.subVariant = fastSubVar;
          if (fastStyleLabel) existing.hermesMeta.styleLabel = fastStyleLabel;
          if (fastBmNick) existing.hermesMeta.benchmarkNickname = fastBmNick;
          existing.updatedAt = nowLabel;
          stats.notesUpdated += 1;
          stats.mutated = true;
        }
        continue;
      }

      const noteJsonFullPath = path.join(batchDir, noteEntry.noteJsonPath);
      if (!isInsideRoot(hermesDir, noteJsonFullPath) || !fs.existsSync(noteJsonFullPath)) {
        batchHadErrors = true;
        stats.shaErrors.push({
          batchId,
          noteId: extNoteId,
          file: noteEntry.noteJsonPath,
          reason: 'missing_note_json',
        });
        continue;
      }

      let noteJsonRaw;
      let actualNoteSha;
      try {
        noteJsonRaw = fs.readFileSync(noteJsonFullPath);
        actualNoteSha = sha256Buffer(noteJsonRaw);
      } catch (err) {
        batchHadErrors = true;
        stats.shaErrors.push({
          batchId,
          noteId: extNoteId,
          file: noteEntry.noteJsonPath,
          reason: err?.message || 'read_error',
        });
        continue;
      }

      if (noteEntry.noteJsonSha256 && actualNoteSha !== noteEntry.noteJsonSha256) {
        batchHadErrors = true;
        stats.shaErrors.push({
          batchId,
          noteId: extNoteId,
          file: noteEntry.noteJsonPath,
          reason: 'note_json_sha256_mismatch',
        });
        continue;
      }

      let noteJson;
      try {
        noteJson = JSON.parse(noteJsonRaw.toString('utf8'));
      } catch {
        batchHadErrors = true;
        stats.shaErrors.push({
          batchId,
          noteId: extNoteId,
          file: noteEntry.noteJsonPath,
          reason: 'invalid_note_json',
        });
        continue;
      }

      // Validate slide assets & build ASCII /hermes-media/ URLs
      const manifestSlides = Array.isArray(noteEntry.slides) && noteEntry.slides.length > 0
        ? noteEntry.slides
        : Array.isArray(noteJson.slides)
          ? noteJson.slides.map((s) => ({
              ...s,
              path: path.posix.join(path.posix.dirname(noteEntry.noteJsonPath), s.path),
            }))
          : [];
      const sortedSlides = [...manifestSlides].sort((a, b) => Number(a.index || 0) - Number(b.index || 0));
      const imageUrls = [];
      let slideFailed = false;
      for (const s of sortedSlides) {
        if (!s || !s.path) continue;
        const relPosix = String(s.path).replace(/\\/g, '/').replace(/^\/+/, '');
        const slideFullPath = path.join(batchDir, relPosix);
        if (!isInsideRoot(hermesDir, slideFullPath) || !fs.existsSync(slideFullPath)) {
          batchHadErrors = true;
          stats.shaErrors.push({
            batchId,
            noteId: extNoteId,
            file: relPosix,
            reason: 'missing_slide',
          });
          slideFailed = true;
          break;
        }
        if (s.sha256) {
          const actualSlideSha = sha256File(slideFullPath);
          if (actualSlideSha !== s.sha256) {
            batchHadErrors = true;
            stats.shaErrors.push({
              batchId,
              noteId: extNoteId,
              file: relPosix,
              reason: 'slide_sha256_mismatch',
            });
            slideFailed = true;
            break;
          }
        }
        imageUrls.push(`/hermes-media/${publishDate}/${versionTag}/${relPosix}`);
      }
      if (slideFailed) continue;

      const bloggerIdRaw = noteJson.blogger?.id || noteEntry.bloggerId || '';
      const bloggerNameRaw = noteJson.blogger?.name || noteEntry.bloggerName || '';
      const matched = resolveCreatorForExternal(db, bloggerIdRaw, bloggerNameRaw);
      if (matched.unmatched) {
        batchHasUnmatched = true;
        addUnmatchedBlogger(stats.unmatchedBloggers, unmatchedSeen, bloggerIdRaw, bloggerNameRaw);
      }

      const publishObj = noteJson.publish || {};
      const { body, tags } = parseHermesBodyAndTags(publishObj.bodyText || '', publishObj.hashtags || []);
      const pinnedText = String(publishObj.pinnedComment?.text || '').trim();
      const quickReplies = Array.isArray(publishObj.faqReplies)
        ? publishObj.faqReplies
            .map((q) => ({
              question: String(q?.question || '').trim(),
              reply: String(q?.reply || '').trim(),
            }))
            .filter((q) => Boolean(q.reply))
        : [];
      const commentFlywheel =
        pinnedText || quickReplies.length > 0
          ? { pinnedComment: pinnedText, quickReplies }
          : undefined;

      const extTopicId = String(noteJson.topicId || noteEntry.topicId || '').trim();
      const subVariant = String(
        noteJson.tracking?.subVariant || noteEntry.subVariant || noteEntry.hookType || ''
      ).trim();
      const catalogEntry = subVariant ? styleCatalog.get(subVariant) || null : null;
      const styleLabel = formatShortStyleName(subVariant, catalogEntry);
      const benchmarkNickname = String(
        catalogEntry?.benchmarkNickname || noteJson.tracking?.benchmarkNickname || ''
      ).trim();
      const hermesMeta = {
        noteId: extNoteId,
        externalNoteKey,
        batchId,
        publishDate,
        generatedDate,
        versionTag,
        runTag,
        batchStatus: batchInfo.status,
        topicId: extTopicId,
        bloggerId: String(bloggerIdRaw).trim(),
        bloggerName: String(bloggerNameRaw).trim(),
        bloggerCode: String(noteJson.blogger?.code || noteEntry.bloggerCode || '').trim(),
        variantRole: String(noteJson.tracking?.variantRole || noteEntry.variantRole || '').trim(),
        visualTemplate: String(noteJson.tracking?.visualTemplate || noteEntry.visualTemplate || '').trim(),
        ...(subVariant ? { subVariant } : {}),
        ...(styleLabel ? { styleLabel } : {}),
        ...(benchmarkNickname ? { benchmarkNickname } : {}),
        coverVisualType: String(noteJson.tracking?.coverVisualType || noteEntry.coverVisualType || '').trim(),
        slideBand: String(noteJson.tracking?.slideBand || noteEntry.slideBand || '').trim(),
        hookType: String(noteJson.tracking?.hookType || noteEntry.hookType || '').trim(),
        suggestedSlot: String(publishObj.suggestedSlot || noteEntry.publishSlot || '').trim(),
        trafficThesis: String(noteJson.tracking?.trafficThesis || '').trim(),
        commentPlaybook: String(noteJson.tracking?.commentPlaybook || '').trim(),
        aiSkuCount: Number(publishObj.aiSkuCount ?? noteEntry.aiSkuCount ?? 0),
        qaPassed: Boolean(noteJson.qa?.passed ?? noteEntry.qaPassed ?? true),
        noteJsonSha256: actualNoteSha,
      };

      const title = String(publishObj.title || noteEntry.title || extNoteId).trim();
      const alternativeTitles = Array.isArray(publishObj.altTitles)
        ? publishObj.altTitles.map((t) => String(t || '').trim()).filter(Boolean)
        : [];

      if (!existing) {
        const record = {
          id: postId,
          sourceType: 'hermes_outbox',
          creatorId: matched.creatorId,
          orgId: matched.orgId,
          dateStr: publishDate,
          headlineNotice: '今天这样发小红书',
          title,
          alternativeTitles,
          body,
          tags,
          coverUrl: imageUrls[0] || '',
          imageUrls,
          contentFormat: 'image_post',
          postMode: 'ready_post',
          bodyMode: body ? 'full' : 'zero_body',
          ...(commentFlywheel ? { commentFlywheel } : {}),
          topicId: extTopicId ? `fuxi-${extTopicId}` : null,
          externalTopicId: extTopicId,
          publishStatus: 'pending_confirm',
          hermesMeta,
          humanRating: null,
          createdAt: nowLabel,
          updatedAt: nowLabel,
        };
        db.xhsPosts.push(record);
        existingById.set(postId, record);
        completePendingRegenRequestsForSyncedNote(db, {
          postId,
          topicId: record.topicId,
          extTopicId,
          creatorId: matched.creatorId,
          batchId,
          extNoteId,
          actualNoteSha,
          nowLabel,
        });
        stats.notesImported += 1;
        stats.mutated = true;
      } else {
        // Strictly preserve lifecycle status and human ratings!
        const batchChanged = existing.hermesMeta?.batchStatus !== batchInfo.status;
        const canUpdateContent = existing.publishStatus === 'pending_confirm';
        const shaChanged = existing.hermesMeta?.noteJsonSha256 !== actualNoteSha;
        if (batchChanged || (canUpdateContent && shaChanged)) {
          if (canUpdateContent && shaChanged) {
            existing.creatorId = matched.creatorId;
            existing.orgId = matched.orgId;
            existing.dateStr = publishDate;
            existing.title = title;
            existing.alternativeTitles = alternativeTitles;
            existing.body = body;
            existing.tags = tags;
            existing.coverUrl = imageUrls[0] || '';
            existing.imageUrls = imageUrls;
            existing.bodyMode = body ? 'full' : 'zero_body';
            existing.commentFlywheel = commentFlywheel;
            existing.topicId = extTopicId ? `fuxi-${extTopicId}` : null;
            existing.externalTopicId = extTopicId;
            completePendingRegenRequestsForSyncedNote(db, {
              postId: existing.id,
              topicId: existing.topicId,
              extTopicId,
              creatorId: matched.creatorId,
              batchId,
              extNoteId,
              actualNoteSha,
              nowLabel,
            });
          }
          existing.hermesMeta = hermesMeta;
          existing.updatedAt = nowLabel;
          stats.notesUpdated += 1;
          stats.mutated = true;
        }
      }
    }

    const nextBatchRecord = {
      contentSha256: batchContentSha,
      status: batchInfo.status,
      hadErrors: batchHadErrors,
      hasUnmatched: batchHasUnmatched,
    };
    if (JSON.stringify(prevBatch || null) !== JSON.stringify(nextBatchRecord)) {
      stats.syncedBatches[batchId] = nextBatchRecord;
      stats.mutated = true;
    }
  }

  return stats;
}

export function syncExternalResults(
  db,
  {
    saveDb = null,
    fuxiOutboxDir = getFuxiOutboxDir(),
    hermesOutboxDir = getHermesOutboxDir(),
  } = {}
) {
  const nowLabel = getBeijingNow().label;
  try {
    const fuxiStats = syncFuxiOutbox(db, fuxiOutboxDir);
    const hermesStats = syncHermesOutbox(db, hermesOutboxDir);
    const mutated = Boolean(fuxiStats.mutated || hermesStats.mutated);

    db.externalSyncMeta = {
      fuxiOutboxDir,
      hermesOutboxDir,
      lastSyncAt: nowLabel,
      lastSyncStatus:
        hermesStats.shaErrors.length > 0 ? 'partial_error' : 'ok',
      lastError:
        hermesStats.shaErrors.length > 0
          ? `${hermesStats.shaErrors.length} 篇 Hermes 笔记校验失败`
          : '',
      fuxi: {
        datesScanned: fuxiStats.datesScanned,
        topicsImported: fuxiStats.topicsImported,
        topicsUpdated: fuxiStats.topicsUpdated,
        topicsPruned: fuxiStats.topicsPruned,
        qaSkippedDates: fuxiStats.qaSkippedDates,
        syncedGeneratedAtByDate: fuxiStats.syncedGeneratedAtByDate,
        unmatchedBloggers: fuxiStats.unmatchedBloggers,
      },
      hermes: {
        batchesScanned: hermesStats.batchesScanned,
        notesImported: hermesStats.notesImported,
        notesUpdated: hermesStats.notesUpdated,
        revokedRemoved: hermesStats.revokedRemoved,
        skippedDeleted: hermesStats.skippedDeleted,
        shaErrors: hermesStats.shaErrors.slice(0, 50),
        syncedBatches: hermesStats.syncedBatches,
        unmatchedBloggers: hermesStats.unmatchedBloggers,
      },
    };

    if (saveDb) saveDb();
    return { ok: true, mutated, syncMeta: db.externalSyncMeta };
  } catch (err) {
    db.externalSyncMeta = {
      ...(db.externalSyncMeta || {}),
      fuxiOutboxDir,
      hermesOutboxDir,
      lastSyncAt: nowLabel,
      lastSyncStatus: 'error',
      lastError: err?.message || '同步失败',
    };
    if (saveDb) saveDb();
    return { ok: false, mutated: false, error: err?.message || '同步失败', syncMeta: db.externalSyncMeta };
  }
}

export function serveHermesMedia(req, res, pathname, customRoot = null) {
  const prefix = '/hermes-media/';
  if (!pathname.startsWith(prefix)) return false;

  const rawReqPath = String(req.url || '').split('?')[0];
  if (rawReqPath.includes('..') || rawReqPath.toLowerCase().includes('%2e%2e')) {
    sendJson(res, 400, { error: '非法路径' });
    return true;
  }

  let relDecoded = '';
  try {
    relDecoded = decodeURIComponent(pathname.slice(prefix.length));
  } catch {
    sendJson(res, 400, { error: '非法路径编码' });
    return true;
  }
  if (!relDecoded || relDecoded.includes('..') || relDecoded.includes('\0') || relDecoded.startsWith('/')) {
    sendJson(res, 400, { error: '非法路径' });
    return true;
  }

  const rootDir = path.resolve(customRoot || getHermesOutboxDir());
  const fullPath = path.resolve(rootDir, relDecoded);
  if (!isInsideRoot(rootDir, fullPath)) {
    sendJson(res, 400, { error: '非法路径' });
    return true;
  }

  const ext = path.extname(fullPath).toLowerCase();
  const contentType = MEDIA_MIME[ext];
  if (!contentType) {
    sendJson(res, 404, { error: '不支持的文件类型' });
    return true;
  }

  let stat;
  try {
    stat = fs.statSync(fullPath);
    if (!stat.isFile()) {
      sendJson(res, 404, { error: '文件不存在' });
      return true;
    }
  } catch {
    sendJson(res, 404, { error: '文件不存在' });
    return true;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': String(stat.size),
    'Cache-Control': 'public, max-age=31536000, immutable',
    ...SECURITY_HEADERS,
  });
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  const stream = fs.createReadStream(fullPath);
  stream.on('error', () => {
    if (!res.headersSent) sendJson(res, 500, { error: '读取图片失败' });
    else if (!res.writableEnded) res.end();
  });
  stream.pipe(res);
  return true;
}

export function startExternalResultsSyncScheduler(getDb, saveDb, options = {}) {
  const intervalMs = options.intervalMs || getExternalSyncIntervalMs();
  let running = false;

  const runOnce = () => {
    if (running) return;
    running = true;
    try {
      const db = getDb();
      if (db) syncExternalResults(db, { saveDb, ...options });
    } catch (err) {
      console.warn('[external-sync] scheduled sync error:', err?.message);
    } finally {
      running = false;
    }
  };

  // Run once immediately on startup (async tick so server binds promptly)
  const bootTimer = setTimeout(runOnce, 50);
  bootTimer.unref?.();

  const timer = setInterval(runOnce, intervalMs);
  timer.unref?.();

  return {
    runOnce,
    close() {
      clearTimeout(bootTimer);
      clearInterval(timer);
    },
  };
}
