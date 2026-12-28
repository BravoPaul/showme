import fs from 'node:fs';
import path from 'node:path';
import { getFuxiSkuCatalogPath, getHermesOutboxDir } from '../env.mjs';
import { formatShortStyleName } from './externalResultsSyncService.mjs';

const ARCHETYPE_LABELS = {
  general_review: '综合测评',
  new_product_review: '新品实测',
  single_sku_qa: '单品答疑',
  dual_sku_pk: '双品对比PK',
  routine_tutorial: '步骤攻略',
  brand_tier_rank: '品牌/红黑榜',
  help_seek: '求助互动',
};

const LAYOUT_LABELS = {
  memo_headline_hero: '备忘录标题封面',
  formula_rows: '护肤公式行封面',
  banner_hero: '横幅大瓶主视觉',
  yellow_help_card: '鹅黄求助卡',
  tier_rank_grid: '夯到拉评级墙',
  caramel_product_card: '焦糖棕单品卡',
  xmind_brace_tree: '大括号脑图',
  photo_caption_raw: '纯实拍原图',
  swimlane_matrix: '泳道肤质矩阵',
  flatlay_collage_ribbon: '平铺镜面拼贴',
  qa_directory_card: '彩色Q&A目录',
  brush_grid_catalog: '品牌网格图鉴',
  bold_outlined_poster: '挑衅描边大字报',
  minimal_quote_card: '极简金句卡',
  quadrant_matrix: '四象限矩阵',
  arrow_benefit_rows: '箭头功效行',
  dual_soft_cards: '柔色双卡对比',
  memo_sections: '备忘录分段内页',
  swatch_grid_2x2: '2x2网格对比',
  dark_cocoa_kv_list: '深咖清单内页',
  borderless_mirror_grid: '无框镜面网格',
  caramel_commentary: '焦糖短评内页',
  tier_rank_rows: '分级行内页',
  packshot_monologue: '白底单品独白',
};

let skuCache = { path: '', mtimeMs: -1, data: null };
let tplCache = { indexPath: '', indexMtimeMs: -1, manifestPath: '', manifestMtimeMs: -1, data: null };

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function normText(v) {
  return String(v || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

function loadRawSkuCatalog(customPath = '') {
  const skuPath = customPath || getFuxiSkuCatalogPath();
  if (!skuPath || !fs.existsSync(skuPath)) {
    return { ok: false, sourcePath: skuPath, updatedAt: null, records: [] };
  }
  const stat = fs.statSync(skuPath);
  if (skuCache.path === skuPath && skuCache.mtimeMs === stat.mtimeMs && skuCache.data) {
    return skuCache.data;
  }
  const raw = readJsonSafe(skuPath);
  const records = Array.isArray(raw?.records) ? raw.records : [];
  const loaded = {
    ok: true,
    sourcePath: skuPath,
    updatedAt: raw?.updatedAt || stat.mtime.toISOString(),
    records,
  };
  skuCache = { path: skuPath, mtimeMs: stat.mtimeMs, data: loaded };
  return loaded;
}

export function getFuxiSkuCatalog({
  skuCatalogPath = '',
  search = '',
  category = '',
  brand = '',
  priceTier = '',
  refreshTier = '',
  status = '',
  hasAcid = '',
  assetStatus = '',
} = {}) {
  const loaded = loadRawSkuCatalog(skuCatalogPath);
  const allItems = loaded.records.map((r) => ({
    skuId: String(r.sku_id || '').trim(),
    brand: String(r.brand || '').trim(),
    canonicalName: String(r.canonical_name || '').trim(),
    aliases: Array.isArray(r.aliases) ? r.aliases.map(String) : [],
    trackId: String(r.track_id || '').trim(),
    categoryL2: String(r.category_l2 || '').trim(),
    priceCny: r.price_cny ?? null,
    priceRange: String(r.price_range || '').trim(),
    priceTier: String(r.price_tier || '').trim(),
    keyIngredients: Array.isArray(r.key_ingredients) ? r.key_ingredients.map(String) : [],
    hasAcid: Boolean(r.has_acid),
    mechanismDomains: Array.isArray(r.mechanism_domains) ? r.mechanism_domains.map(String) : [],
    skinTypeFit: Array.isArray(r.skin_type_fit) ? r.skin_type_fit.map(String) : [],
    seasonality: String(r.seasonality || '').trim(),
    metrics30d: r.metrics_30d && typeof r.metrics_30d === 'object' ? r.metrics_30d : {},
    evidenceTier: String(r.evidence_tier || '').trim(),
    verifiedPainPoints: Array.isArray(r.verified_pain_points) ? r.verified_pain_points.map(String) : [],
    versionControversy: Array.isArray(r.version_controversy) ? r.version_controversy.map(String) : [],
    realBuyingQuestions: Array.isArray(r.real_buying_questions) ? r.real_buying_questions.map(String) : [],
    status: String(r.status || '').trim(),
    refreshTier: String(r.refresh_tier || '').trim(),
    localAssetStatus: String(r.local_asset_status || 'missing').trim(),
    hot1000Rank: r.hot1000_rank ?? null,
    discoveredFrom: String(r.discovered_from || '').trim(),
    lastRefreshedAt: r.last_refreshed_at || null,
  }));

  const countMap = (values) => {
    const m = new Map();
    for (const v of values) {
      if (!v) continue;
      m.set(v, (m.get(v) || 0) + 1);
    }
    return [...m.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, 'zh-CN'));
  };

  const facets = {
    categories: countMap(allItems.map((x) => x.categoryL2)),
    brands: countMap(allItems.map((x) => x.brand)),
    priceTiers: countMap(allItems.map((x) => x.priceTier)),
    refreshTiers: countMap(allItems.map((x) => x.refreshTier)),
    statuses: countMap(allItems.map((x) => x.status)),
    assetStatuses: countMap(allItems.map((x) => x.localAssetStatus)),
    hasAcidCount: allItems.filter((x) => x.hasAcid).length,
    assetReadyCount: allItems.filter((x) => x.localAssetStatus && x.localAssetStatus !== 'missing').length,
  };

  const q = String(search || '').trim().toLowerCase();
  const filtered = allItems
    .filter((x) => !category || x.categoryL2 === category)
    .filter((x) => !brand || x.brand === brand)
    .filter((x) => !priceTier || x.priceTier === priceTier)
    .filter((x) => !refreshTier || x.refreshTier === refreshTier)
    .filter((x) => !status || x.status === status)
    .filter((x) => {
      if (hasAcid === 'true' || hasAcid === '1') return x.hasAcid;
      if (hasAcid === 'false' || hasAcid === '0') return !x.hasAcid;
      return true;
    })
    .filter((x) => !assetStatus || x.localAssetStatus === assetStatus)
    .filter((x) => {
      if (!q) return true;
      const hay = [
        x.skuId,
        x.brand,
        x.canonicalName,
        ...x.aliases,
        x.categoryL2,
        ...x.keyIngredients,
        ...x.verifiedPainPoints,
        ...x.realBuyingQuestions,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

  return {
    ok: loaded.ok,
    sourcePath: loaded.sourcePath,
    updatedAt: loaded.updatedAt,
    totalCount: allItems.length,
    filteredCount: filtered.length,
    facets,
    items: filtered,
  };
}

function toHermesMediaUrl(relPath) {
  const clean = String(relPath || '').replace(/^\/+/, '').replace(/\\/g, '/');
  return clean ? `/hermes-media/style-library/${clean}` : '';
}

function loadCuratedStylesRaw(customOutboxDir = '') {
  const hermesOutboxDir = customOutboxDir || getHermesOutboxDir();
  const libDir = path.join(hermesOutboxDir, 'style-library');
  const indexPath = path.join(libDir, 'index.json');
  const manifestPath = path.join(libDir, 'curated-manifest.json');

  if (!fs.existsSync(indexPath)) {
    return {
      ok: false,
      sourceDir: libDir,
      generatedAt: null,
      manifestUsed: false,
      bloggers: [],
      styles: [],
    };
  }

  const indexStat = fs.statSync(indexPath);
  const manifestExists = fs.existsSync(manifestPath);
  const manifestMtimeMs = manifestExists ? fs.statSync(manifestPath).mtimeMs : -1;

  if (
    tplCache.indexPath === indexPath &&
    tplCache.indexMtimeMs === indexStat.mtimeMs &&
    tplCache.manifestPath === manifestPath &&
    tplCache.manifestMtimeMs === manifestMtimeMs &&
    tplCache.data
  ) {
    return tplCache.data;
  }

  const idx = readJsonSafe(indexPath);
  const manifest = manifestExists ? readJsonSafe(manifestPath) : null;
  const curatedAllowSet =
    manifest && Array.isArray(manifest.curatedStyleIds) && manifest.curatedStyleIds.length > 0
      ? new Set(manifest.curatedStyleIds.map((id) => String(id).trim()))
      : null;

  const rawStyles = Array.isArray(idx?.styles) ? idx.styles : [];

  // Triple-lock curated filter (zero junk placeholders, zero single-note drafts)
  const curatedStyles = rawStyles
    .filter((s) => {
      const styleId = String(s?.styleId || '').trim();
      if (!styleId) return false;
      if (s?.sourceKind !== 'blogger') return false;
      if (/^showme_.*_imported$/i.test(styleId)) return false;
      if (curatedAllowSet && !curatedAllowSet.has(styleId)) return false;
      return true;
    })
    .map((s) => {
      const styleId = String(s.styleId).trim();
      const rawExFromManifest =
        manifest?.exampleNotesByStyleId && typeof manifest.exampleNotesByStyleId === 'object'
          ? manifest.exampleNotesByStyleId[styleId]
          : null;
      const fallbackNotePath = path.join(libDir, 'styles', styleId, 'example-note', 'note.json');
      const rawEx =
        rawExFromManifest ||
        (fs.existsSync(fallbackNotePath) ? readJsonSafe(fallbackNotePath) : null);
      const exSlides = Array.isArray(rawEx?.slides)
        ? rawEx.slides.map(toHermesMediaUrl).filter(Boolean)
        : [];
      const exampleNote =
        rawEx && exSlides.length > 0
          ? {
              noteId: String(rawEx.noteId || '').trim(),
              noteUrl: String(rawEx.noteUrl || '').trim(),
              authorNickname: String(rawEx.authorNickname || s.benchmarkNickname || '').trim(),
              title: String(rawEx.title || '').trim(),
              body: String(rawEx.body || '').trim(),
              tags: Array.isArray(rawEx.tags) ? rawEx.tags.map(String) : [],
              likes: Number(rawEx.likes ?? 0) || 0,
              collected: Number(rawEx.collected ?? 0) || 0,
              comments: Number(rawEx.comments ?? 0) || 0,
              createDate: String(rawEx.createDate || '').trim(),
              slideCount: exSlides.length,
              slideUrls: exSlides,
            }
          : null;

      const fallbackPreviews = Array.isArray(s.previews)
        ? s.previews.map(toHermesMediaUrl).filter(Boolean)
        : [];
      const contactSheetUrl = exampleNote
        ? ''
        : s.contactSheet
          ? toHermesMediaUrl(s.contactSheet)
          : '';
      const coverPreviewUrl = exampleNote
        ? exampleNote.slideUrls[0]
        : fallbackPreviews[0] || contactSheetUrl || '';
      const innerPreviewUrl = exampleNote
        ? exampleNote.slideUrls[1] || ''
        : fallbackPreviews[1] || '';
      const previewUrls = exampleNote
        ? exampleNote.slideUrls
        : [
            ...fallbackPreviews,
            ...(contactSheetUrl && !fallbackPreviews.includes(contactSheetUrl)
              ? [contactSheetUrl]
              : []),
          ];
      const topicArchetypes = Array.isArray(s.topicArchetypes) ? s.topicArchetypes.map(String) : [];
      const shortLabel = formatShortStyleName(styleId, {
        label: s.name || s.label || '',
        benchmarkNickname: s.benchmarkNickname || '',
      });
      return {
        styleId,
        routeId: String(s.routeId || styleId).trim(),
        name: String(s.name || styleId).trim(),
        shortLabel,
        summary: String(s.summary || '').trim(),
        benchmarkXhsUserId: String(s.benchmarkXhsUserId || '').trim(),
        benchmarkNickname: String(s.benchmarkNickname || '').trim(),
        topicArchetypes,
        archetypeLabels: topicArchetypes.map((a) => ARCHETYPE_LABELS[a] || a),
        coverLayoutKind: String(s.coverLayoutKind || '').trim(),
        coverLayoutLabel: LAYOUT_LABELS[s.coverLayoutKind] || String(s.coverLayoutKind || '').trim(),
        innerLayoutKind: String(s.innerLayoutKind || '').trim(),
        innerLayoutLabel: LAYOUT_LABELS[s.innerLayoutKind] || String(s.innerLayoutKind || '').trim(),
        requiresSku: Boolean(s.requiresSku),
        slideCountRange: Array.isArray(s.slideCountRange) ? s.slideCountRange : [1, 6],
        coverPreviewUrl,
        innerPreviewUrl,
        contactSheetUrl,
        previewUrls,
        exampleNote,
      };
    });

  const bloggerMap = new Map();
  for (const s of curatedStyles) {
    const key = s.benchmarkXhsUserId || s.benchmarkNickname;
    if (!bloggerMap.has(key)) {
      bloggerMap.set(key, {
        benchmarkXhsUserId: s.benchmarkXhsUserId,
        nickname: s.benchmarkNickname,
        styleCount: 0,
        styleIds: [],
      });
    }
    const b = bloggerMap.get(key);
    b.styleCount += 1;
    b.styleIds.push(s.styleId);
  }
  const bloggers = [...bloggerMap.values()].sort(
    (a, b) => b.styleCount - a.styleCount || a.nickname.localeCompare(b.nickname, 'zh-CN')
  );

  const loaded = {
    ok: true,
    sourceDir: libDir,
    generatedAt: manifest?.generatedAt || idx?.generatedAt || indexStat.mtime.toISOString(),
    manifestUsed: Boolean(curatedAllowSet),
    bloggers,
    styles: curatedStyles,
  };
  tplCache = {
    indexPath,
    indexMtimeMs: indexStat.mtimeMs,
    manifestPath,
    manifestMtimeMs,
    data: loaded,
  };
  return loaded;
}

export function findCuratedHermesTemplate(styleId, { hermesOutboxDir = '' } = {}) {
  const target = String(styleId || '').trim();
  if (!target) return null;
  const loaded = loadCuratedStylesRaw(hermesOutboxDir);
  return loaded.styles.find((s) => s.styleId === target || s.routeId === target) || null;
}

export function getHermesTemplateCatalog({
  hermesOutboxDir = '',
  db = null,
  creatorId = '',
  benchmarkXhsUserId = '',
  archetype = '',
  requiresSku = '',
  search = '',
} = {}) {
  const loaded = loadCuratedStylesRaw(hermesOutboxDir);

  const creatorBmUids = new Set();
  const creatorBmNicks = new Set();
  if (creatorId && Array.isArray(db?.creators)) {
    const creator = db.creators.find((c) => c && c.id === creatorId);
    for (const bm of Array.isArray(creator?.benchmarkAccounts) ? creator.benchmarkAccounts : []) {
      const uid = String(bm?.xhsUserId || bm?.xhs_user_id || '').trim();
      const nick = normText(bm?.nickname || bm?.name || '');
      if (uid) creatorBmUids.add(uid);
      if (nick) creatorBmNicks.add(nick);
    }
  }

  const allArchetypesSet = new Set();
  for (const s of loaded.styles) {
    for (const a of s.topicArchetypes) allArchetypesSet.add(a);
  }
  const archetypes = [...allArchetypesSet].map((value) => ({
    value,
    label: ARCHETYPE_LABELS[value] || value,
  }));

  const q = String(search || '').trim().toLowerCase();
  const items = loaded.styles
    .map((s) => {
      const isCreatorBenchmark = Boolean(
        (s.benchmarkXhsUserId && creatorBmUids.has(s.benchmarkXhsUserId)) ||
          (s.benchmarkNickname && creatorBmNicks.has(normText(s.benchmarkNickname)))
      );
      return { ...s, isCreatorBenchmark };
    })
    .filter((s) => !benchmarkXhsUserId || s.benchmarkXhsUserId === benchmarkXhsUserId)
    .filter((s) => !archetype || s.topicArchetypes.includes(archetype))
    .filter((s) => {
      if (requiresSku === 'true' || requiresSku === '1') return s.requiresSku;
      if (requiresSku === 'false' || requiresSku === '0') return !s.requiresSku;
      return true;
    })
    .filter((s) => {
      if (!q) return true;
      const hay = [
        s.styleId,
        s.name,
        s.shortLabel,
        s.summary,
        s.benchmarkNickname,
        s.coverLayoutLabel,
        ...s.archetypeLabels,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => {
      if (a.isCreatorBenchmark !== b.isCreatorBenchmark) return a.isCreatorBenchmark ? -1 : 1;
      const cmpBm = a.benchmarkNickname.localeCompare(b.benchmarkNickname, 'zh-CN');
      if (cmpBm !== 0) return cmpBm;
      return a.styleId.localeCompare(b.styleId);
    });

  return {
    ok: loaded.ok,
    sourceDir: loaded.sourceDir,
    generatedAt: loaded.generatedAt,
    manifestUsed: loaded.manifestUsed,
    totalCount: loaded.styles.length,
    filteredCount: items.length,
    bloggers: loaded.bloggers,
    archetypes,
    items,
  };
}
