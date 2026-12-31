// src/schema/layout-ir.ts
import { z } from "zod";

// src/schema/extensible-registries.ts
var BUILT_IN_TEMPLATE_ARCHETYPE_IDS = [
  "editorial_memo",
  "banner_spotlight",
  "poster_quote_hook",
  "multi_sku_catalog",
  "forreals_monologue",
  "xmind_swatch_realshot",
  "tier_rank_list"
];
var BUILT_IN_COVER_LAYOUT_KINDS = [
  "banner_hero",
  "memo_headline_hero",
  "formula_rows",
  "yellow_help_card",
  "tier_rank_grid",
  "caramel_product_card",
  "bold_outlined_poster",
  "minimal_quote_card",
  "quadrant_matrix",
  "arrow_benefit_rows",
  "dual_soft_cards",
  "qa_directory_card",
  "brush_grid_catalog",
  "xmind_brace_tree",
  "swimlane_matrix",
  "flatlay_collage_ribbon",
  "photo_caption_raw"
];
var BUILT_IN_INNER_LAYOUT_KINDS = [
  "memo_sections",
  "tier_rank_rows",
  "caramel_commentary",
  "checklist_cards",
  "photo_caption_raw",
  "packshot_monologue",
  "swatch_grid_2x2",
  "dark_cocoa_kv_list",
  "borderless_mirror_grid"
];
var BUILT_IN_ARCHETYPE_SET = new Set(BUILT_IN_TEMPLATE_ARCHETYPE_IDS);
var BUILT_IN_COVER_SET = new Set(BUILT_IN_COVER_LAYOUT_KINDS);
var BUILT_IN_INNER_SET = new Set(BUILT_IN_INNER_LAYOUT_KINDS);
var runtimeCoverLayoutKinds = /* @__PURE__ */ new Set();
var runtimeInnerLayoutKinds = /* @__PURE__ */ new Set();
function isKnownCoverLayoutKind(layoutKind) {
  return BUILT_IN_COVER_SET.has(layoutKind) || runtimeCoverLayoutKinds.has(layoutKind);
}
function isKnownInnerLayoutKind(layoutKind) {
  return BUILT_IN_INNER_SET.has(layoutKind) || runtimeInnerLayoutKinds.has(layoutKind);
}
function isKnownLayoutKind(layoutKind) {
  return isKnownCoverLayoutKind(layoutKind) || isKnownInnerLayoutKind(layoutKind);
}
function listKnownLayoutKinds() {
  return [
    .../* @__PURE__ */ new Set([
      ...BUILT_IN_COVER_LAYOUT_KINDS,
      ...BUILT_IN_INNER_LAYOUT_KINDS,
      ...runtimeCoverLayoutKinds,
      ...runtimeInnerLayoutKinds
    ])
  ];
}

// src/schema/layout-ir.ts
var VisualTemplateSchema = z.enum([
  "tpl01_ios_notes",
  "tpl02_notion_guide",
  "tpl03_swimlane_matrix",
  "tpl04_brace_tree",
  "tpl05_catalog_tier",
  "tpl06_viral_hook",
  "tpl07_pk_strip",
  "tpl08_native_raw",
  "tpl09_sticker_collage",
  "tpl10_banner_hero",
  "tpl11_ep_native_cards",
  "tpl_blueprint"
]);
var CopyTemplateSchema = z.enum(["T0", "T1", "T2", "T3", "T4", "T5", "T6", "RAW_SHORT"]);
var HighlightColorSchema = z.enum([
  "none",
  "yellow",
  "yellow-strong",
  "orange",
  "orange-soft",
  "pink",
  "blue",
  "mint",
  "purple",
  "gray",
  "butter",
  "lime",
  "ice",
  "red-text"
]);
var UnderlineColorSchema = z.enum([
  "none",
  "dark",
  "red",
  "amber",
  "blue",
  "pink",
  "purple",
  "mint"
]);
var InlineSegmentSchema = z.object({
  text: z.string(),
  hl: HighlightColorSchema.optional(),
  underline: z.union([z.boolean(), UnderlineColorSchema]).optional(),
  bold: z.boolean().optional(),
  nowrap: z.boolean().optional(),
  color: z.string().optional()
});
var RichLineSchema = z.array(InlineSegmentSchema);
var HeadlineBlockSchema = z.object({
  type: z.literal("headline"),
  lines: z.array(z.string()).min(1),
  align: z.enum(["left", "center"]).default("left"),
  size: z.enum(["xl", "lg", "md"]).default("lg"),
  accentLineIndex: z.number().int().optional(),
  accentStyle: z.enum(["orange_pill", "yellow_bar", "red_underline", "none"]).default("none"),
  subtitle: z.string().optional()
});
var OrangeAnchorHeadlineBlockSchema = z.object({
  type: z.literal("orange_anchor_headline"),
  lines: z.array(z.string()).min(1),
  tone: z.enum(["orange", "amber", "red", "pink"]).default("orange"),
  align: z.enum(["left", "center"]).default("left")
});
var QuoteBarBlockSchema = z.object({
  type: z.literal("quote_bar"),
  segments: RichLineSchema,
  tone: z.enum(["gray", "purple", "orange", "blue"]).default("gray")
});
var CalloutBoxBlockSchema = z.object({
  type: z.literal("callout_box"),
  title: z.string().optional(),
  titleBadge: z.enum(["check_yellow", "check_green", "info", "warn", "pin", "none"]).default("none"),
  titleColor: z.enum(["dark", "orange", "red", "blue", "purple", "mint"]).default("dark"),
  paragraphs: z.array(RichLineSchema).min(1),
  tone: z.enum(["gray", "orange_tint", "purple_tint", "blue_tint", "mint_tint"]).default("gray"),
  compact: z.boolean().optional()
});
var CapsuleHeaderBlockSchema = z.object({
  type: z.literal("capsule_header"),
  text: z.string(),
  badge: z.enum(["check_green", "check_yellow", "num_1", "num_2", "num_3", "num_4", "num_5", "warn", "qa", "pin", "none"]).default("check_green"),
  tone: z.enum(["gray", "orange", "blue", "purple", "pink", "dark"]).default("gray"),
  textColor: z.enum(["dark", "orange", "red", "blue", "purple", "white"]).default("dark")
});
var DashedDirectoryBlockSchema = z.object({
  type: z.literal("dashed_directory"),
  subtitle: z.string(),
  rows: z.array(
    z.object({
      tag: z.string().optional(),
      title: z.string(),
      desc: z.string(),
      skuIds: z.array(z.string()).min(1).max(3)
    })
  ).min(2).max(4)
});
var SkuStripBlockSchema = z.object({
  type: z.literal("sku_strip"),
  skuIds: z.array(z.string()).min(1).max(4),
  labels: z.array(z.string()).optional(),
  subLabels: z.array(z.string()).optional(),
  labelPosition: z.enum(["top", "bottom", "pill_right", "none"]).default("bottom"),
  pillTone: z.enum(["olive", "navy", "slate", "plum", "amber", "dark"]).default("navy"),
  maxHeightPx: z.number().int().min(120).max(640).default(380),
  framed: z.boolean().default(false),
  showPlus: z.boolean().default(false),
  shadow: z.enum(["soft", "clean", "none"]).default("soft")
});
var ParagraphBlockSchema = z.object({
  type: z.literal("paragraph"),
  segments: RichLineSchema,
  size: z.enum(["lg", "md", "sm"]).default("md"),
  leading: z.enum(["relaxed", "normal", "tight"]).default("relaxed")
});
var ChecklistBlockSchema = z.object({
  type: z.literal("checklist"),
  items: z.array(
    z.object({
      marker: z.enum(["num_1", "num_2", "num_3", "num_4", "num_5", "num_6", "check", "cross", "warn", "dot", "arrow", "q", "a", "none"]).default("dot"),
      label: z.string().optional(),
      segments: RichLineSchema
    })
  ).min(1),
  gap: z.enum(["lg", "md", "sm"]).default("md")
});
var SummaryBannerBlockSchema = z.object({
  type: z.literal("summary_banner"),
  label: z.string().default("\u603B\u7ED3\uFF1A"),
  segments: RichLineSchema,
  tone: z.enum(["purple", "orange", "blue", "yellow", "dark"]).default("purple")
});
var QaBlockSchema = z.object({
  type: z.literal("qa_card"),
  qIndex: z.string(),
  question: z.string(),
  verdict: z.string().optional(),
  answer: RichLineSchema
});
var BottomBarBlockSchema = z.object({
  type: z.literal("bottom_bar"),
  leftText: z.string(),
  rightText: z.string().optional(),
  tone: z.enum(["dark", "orange", "slate"]).default("dark")
});
var ProductTagRowSchema = z.object({
  type: z.literal("product_tag_row"),
  skuId: z.string(),
  tag: z.string(),
  tagColor: z.enum(["olive", "navy", "slate", "terracotta", "plum", "amber", "dark"]).default("navy"),
  title: z.string(),
  desc: RichLineSchema,
  reverse: z.boolean().optional()
});
var DividerBlockSchema = z.object({
  type: z.literal("divider"),
  style: z.enum(["solid", "dashed", "light"]).default("light")
});
var SpacerBlockSchema = z.object({
  type: z.literal("spacer"),
  heightPx: z.number().int().min(4).max(120)
});
var EmbeddedShotBlockSchema = z.object({
  type: z.literal("embedded_shot"),
  scenePath: z.string(),
  heightPx: z.number().int().min(180).max(620).default(360),
  caption: z.string().optional(),
  rounded: z.boolean().default(true),
  objectPosition: z.string().optional()
});
var DataTableBlockSchema = z.object({
  type: z.literal("data_table"),
  title: z.string().optional(),
  headers: z.array(z.string()).min(2).max(5),
  colWidths: z.array(z.string()).optional(),
  tone: z.enum(["dark", "amber", "blue", "purple", "brick_red"]).default("dark"),
  rows: z.array(z.array(z.string())).min(2).max(10),
  footnote: z.string().optional()
});
var SplitQaCoverBlockSchema = z.object({
  type: z.literal("split_qa_cover"),
  layout: z.enum(["stacked_top", "side_by_side"]).default("stacked_top"),
  skuIds: z.array(z.string()).min(1).max(3),
  titleLines: z.array(z.string()).min(1).max(3),
  panelTone: z.enum(["lavender", "ice", "warm"]).default("ice"),
  badgeText: z.string().optional(),
  questions: z.array(z.string()).min(2).max(6),
  bottomHint: z.string().optional()
});
var CcTextureCoverBlockSchema = z.object({
  type: z.literal("cc_texture_cover"),
  scenePath: z.string(),
  heroSkuId: z.string().optional(),
  overlayTitle: z.string(),
  overlayAccentHex: z.string().optional(),
  footerHeadline: z.string(),
  footerSubline: z.string(),
  checkNote: z.string().optional()
});
var EditorialVsCoverBlockSchema = z.object({
  type: z.literal("editorial_vs_cover"),
  kicker: z.string().optional(),
  titleLines: z.array(z.string()).min(1).max(3),
  leftSkuId: z.string(),
  rightSkuId: z.string(),
  leftTag: z.string(),
  rightTag: z.string(),
  leftSub: z.string().optional(),
  rightSub: z.string().optional(),
  texturePath: z.string().optional(),
  textureCaption: z.string().optional(),
  bgTone: z.enum(["ivory", "alabaster", "white"]).default("ivory")
});
var TimelineBarBlockSchema = z.object({
  type: z.literal("timeline_bar"),
  title: z.string().optional(),
  accentTone: z.enum(["sage", "blue", "amber", "slate"]).default("sage"),
  steps: z.array(
    z.object({
      stage: z.string(),
      title: z.string(),
      desc: z.string()
    })
  ).min(3).max(4)
});
var VerdictStripBlockSchema = z.object({
  type: z.literal("verdict_strip"),
  tone: z.enum(["black", "terracotta", "slate"]).default("black"),
  tags: z.array(z.string()).max(4).optional(),
  text: RichLineSchema,
  stars: z.number().min(0).max(5).optional()
});
var PosterListBlockSchema = z.object({
  type: z.literal("poster_list"),
  mastheadTitle: z.string(),
  mastheadBg: z.enum(["yellow", "black"]).default("yellow"),
  rows: z.array(
    z.object({
      item: z.string(),
      culprit: z.string().optional()
    })
  ).min(3).max(20)
});
var ContentBlockSchema = z.discriminatedUnion("type", [
  HeadlineBlockSchema,
  OrangeAnchorHeadlineBlockSchema,
  QuoteBarBlockSchema,
  CalloutBoxBlockSchema,
  CapsuleHeaderBlockSchema,
  DashedDirectoryBlockSchema,
  SkuStripBlockSchema,
  ParagraphBlockSchema,
  ChecklistBlockSchema,
  SummaryBannerBlockSchema,
  QaBlockSchema,
  BottomBarBlockSchema,
  ProductTagRowSchema,
  DividerBlockSchema,
  SpacerBlockSchema,
  EmbeddedShotBlockSchema,
  DataTableBlockSchema,
  SplitQaCoverBlockSchema,
  CcTextureCoverBlockSchema,
  EditorialVsCoverBlockSchema,
  TimelineBarBlockSchema,
  VerdictStripBlockSchema,
  PosterListBlockSchema
]);
var TierRankSchema = z.enum(["\u592F", "\u9876\u7EA7", "\u4EBA\u4E0A\u4EBA", "NPC", "\u62C9\u5B8C\u4E86"]);
var TierWallItemSchema = z.object({
  skuId: z.string(),
  rank: TierRankSchema,
  rotateDeg: z.number().min(-15).max(15).default(-4),
  stampOffsetY: z.number().optional(),
  shortName: z.string().optional()
});
var TierPairItemSchema = z.object({
  index: z.number().int().min(1).max(30),
  skuId: z.string(),
  name: z.string(),
  rank: TierRankSchema,
  tierHeader: z.string().optional(),
  tierSubHeader: z.string().optional(),
  fields: z.array(
    z.object({
      key: z.string(),
      segments: RichLineSchema
    })
  ).min(2).max(5)
});
var FeishuDiagnosticItemSchema = z.object({
  index: z.number().int().min(1).max(20),
  skuId: z.string(),
  name: z.string(),
  subtitle: z.string().optional(),
  volumeLabel: z.string().optional(),
  ratingBadge: z.string().optional(),
  accentTone: z.enum(["blue", "teal", "brick_red", "amber", "slate"]).optional(),
  textureTag: z.string().optional(),
  suitableFor: RichLineSchema,
  ingredientsAndEvidence: RichLineSchema,
  howToUse: z.array(RichLineSchema).min(1).max(4),
  howToPair: z.array(RichLineSchema).min(1).max(4),
  verdict: z.string().optional()
});
var ComparisonTableSlideSchema = z.object({
  title: z.string(),
  subtitle: z.string().optional(),
  accentTone: z.enum(["dark", "brick_red", "blue", "teal", "slate"]).default("dark"),
  colHeaders: z.array(z.string()).length(4).optional(),
  rows: z.array(
    z.object({
      skuId: z.string().optional(),
      name: z.string(),
      spec: z.string(),
      badge: z.string(),
      badgeTone: z.enum(["red", "orange", "blue", "teal", "gray", "dark"]).default("blue"),
      bestFor: z.string(),
      tip: z.string()
    })
  ).min(3).max(10),
  extraCardTitle: z.string().optional(),
  extraCardRows: z.array(z.object({ label: z.string(), text: z.string() })).optional(),
  footerNote: z.string().optional()
});
var SlideIRSchema = z.object({
  id: z.string(),
  role: z.enum(["cover", "content", "closing_real_shot", "collage"]).default("content"),
  ratioMode: z.enum(["fixed_3_4", "flex_vertical", "fixed_4_3"]).default("fixed_3_4"),
  minHeightPx: z.number().int().default(1440),
  maxHeightPx: z.number().int().default(1680),
  pageNumberLabel: z.string().optional(),
  showPageNumber: z.boolean().optional(),
  // TPL01 / TPL02 block-driven layout
  tplVariant: z.string().optional(),
  chromeMode: z.enum(["ios", "pure", "minimal"]).optional(),
  blocks: z.array(ContentBlockSchema).optional(),
  bottomPinnedBlock: ContentBlockSchema.optional(),
  showAccountBar: z.boolean().optional(),
  showStatusBar: z.boolean().optional(),
  scrollProgress: z.number().min(0).max(1).optional(),
  statusTime: z.string().optional(),
  statusBattery: z.number().int().min(20).max(100).optional(),
  // Real-shot / creative collage slides (TPL01 tail / TPL02 collage)
  realShot: z.object({
    mode: z.enum(["single", "split_50_50", "pip", "magnifier", "grid_2x3"]),
    images: z.array(z.string()).min(1),
    labels: z.array(z.string()).optional(),
    labelPosition: z.enum(["bottom_right", "bottom_left", "top_left", "none"]).default("none"),
    pipImage: z.string().optional(),
    pipLabel: z.string().optional(),
    magnifier: z.object({
      image: z.string(),
      targetX: z.number().min(0.1).max(0.9),
      targetY: z.number().min(0.1).max(0.9),
      zoomCenterX: z.number().min(0.1).max(0.9),
      zoomCenterY: z.number().min(0.1).max(0.9),
      lensX: z.number().min(0.1).max(0.9),
      lensY: z.number().min(0.1).max(0.9),
      lensRadiusPx: z.number().int().default(155),
      zoomScale: z.number().min(1.5).max(4).default(2.3),
      caption: z.string().optional()
    }).optional(),
    gridProducts: z.array(z.object({ skuId: z.string(), name: z.string(), textureLabel: z.string(), textureImg: z.string() })).optional(),
    overlayTitle: z.string().optional()
  }).optional(),
  // TPL05 Skin A: Tier cover wall + pair page
  tierCover: z.object({
    bannerLines: z.array(z.string()).min(1).max(2),
    subBanner: z.string().optional(),
    columns: z.number().int().min(2).max(5).default(4),
    items: z.array(TierWallItemSchema).min(4).max(16)
  }).optional(),
  tierPair: z.object({
    items: z.array(TierPairItemSchema).min(1).max(2)
  }).optional(),
  // TPL05 Skin B: Feishu diagnostic cover + single card
  feishuCover: z.object({
    bannerLines: z.array(z.string()).min(1).max(2),
    bannerTone: z.enum(["brick_red", "terracotta", "navy"]).default("brick_red"),
    topSkuIds: z.array(z.string()).min(1).max(4),
    bottomSkuIds: z.array(z.string()).min(1).max(4),
    subCaption: z.string().optional(),
    skuLabels: z.record(z.string()).optional()
  }).optional(),
  feishuCard: FeishuDiagnosticItemSchema.optional(),
  // TPL05 Skin C: Minimalist catalog grid cover + single product page
  minimalCover: z.object({
    skuIds: z.array(z.string()).min(2).max(9),
    columns: z.number().int().min(2).max(3).default(2),
    showZeroText: z.boolean().default(true),
    subtitle: z.string().optional(),
    kicker: z.string().optional(),
    itemMeta: z.array(
      z.object({
        name: z.string(),
        spec: z.string(),
        tag: z.string(),
        tagTone: z.enum(["blue", "purple", "orange", "slate", "red"]).optional()
      })
    ).optional(),
    footerHint: z.string().optional()
  }).optional(),
  minimalCard: z.object({
    skuId: z.string(),
    title: z.string(),
    tagline: z.string().optional(),
    volumeLabel: z.string().optional(),
    ratingBadge: z.string().optional(),
    lines: z.array(RichLineSchema).min(4).max(14),
    avoidNote: z.string().optional(),
    showDivider: z.boolean().default(true)
  }).optional(),
  comparisonTable: ComparisonTableSlideSchema.optional(),
  // === TPL03: Swimlane Matrix + Dark Cocoa Deep-Dive (Cluster B) ===
  swimlaneCover: z.object({
    title: z.string().optional(),
    subtitle: z.string().optional(),
    theme: z.enum(["sage_cocoa", "linen_navy", "slate_cream"]).default("sage_cocoa"),
    lanes: z.array(
      z.object({
        laneTitle: z.string(),
        benefits: z.array(z.string()).min(1).max(2),
        skuIds: z.array(z.string()).min(2).max(5),
        captions: z.array(z.string()).optional()
      })
    ).min(3).max(6)
  }).optional(),
  darkDeepDive: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    theme: z.enum(["sage_cocoa", "linen_navy", "slate_cream"]).default("sage_cocoa"),
    items: z.array(
      z.object({
        skuId: z.string(),
        brand: z.string(),
        name: z.string(),
        kvRows: z.array(z.object({ label: z.string(), text: z.string() })).min(1).max(3),
        badge: z.string().optional()
      })
    ).min(1).max(4)
  }).optional(),
  darkSplitShowcase: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    theme: z.enum(["sage_cocoa", "linen_navy", "slate_cream"]).default("sage_cocoa"),
    swatches: z.array(
      z.object({
        scenePath: z.string(),
        label: z.string(),
        desc: z.string()
      })
    ).min(1).max(3),
    skuIds: z.array(z.string()).optional(),
    verdictNote: z.string().optional()
  }).optional(),
  // === TPL04: Curly-Brace Pairing Tree & Formula Routine (Cluster A) ===
  braceCover: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    accentMode: z.enum(["chromatic", "teal", "amber"]).default("chromatic"),
    branches: z.array(
      z.object({
        goal: z.string(),
        accentHex: z.string().optional(),
        items: z.array(z.object({ skuId: z.string().optional(), label: z.string() })).min(1).max(2),
        bullets: z.array(z.string()).max(3).optional()
      })
    ).min(3).max(5)
  }).optional(),
  ampmEquation: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    accentMode: z.enum(["chromatic", "teal", "amber"]).default("chromatic"),
    routines: z.array(
      z.object({
        time: z.string(),
        tag: z.string().optional(),
        steps: z.array(z.object({ skuId: z.string().optional(), label: z.string() })).min(1).max(4),
        outcome: z.string().optional()
      })
    ).min(2).max(4),
    footnote: z.string().optional()
  }).optional(),
  howtoCard: z.object({
    kicker: z.string(),
    title: z.string(),
    tint: z.enum(["ice", "amber", "sage", "neutral"]).default("ice"),
    heroSkuIds: z.array(z.string()).min(1).max(3),
    principle: z.string(),
    steps: z.array(z.string()).min(2).max(4),
    freqNote: z.string(),
    warning: z.string().optional()
  }).optional(),
  heroVerdict: z.object({
    kicker: z.string(),
    title: z.string(),
    heroSkuId: z.string(),
    kvRows: z.array(z.object({ key: z.string(), text: z.string() })).min(3).max(5),
    oneLiner: z.string()
  }).optional(),
  // === TPL05 v3 Unboxed / Matrix / Mirror-Editorial Upgrades ===
  unboxedTierCover: z.object({
    bannerLines: z.array(z.string()).min(1).max(2),
    subLine: z.string().optional(),
    columns: z.number().int().min(2).max(5).default(4),
    items: z.array(
      z.object({
        skuId: z.string(),
        rank: TierRankSchema,
        shortName: z.string().optional(),
        rotateDeg: z.number().min(-15).max(15).default(-5)
      })
    ).min(4).max(12)
  }).optional(),
  formulaMatrix: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    rows: z.array(
      z.object({
        skinTag: z.string(),
        tone: z.enum(["charcoal", "red", "blue", "sage"]).default("charcoal"),
        items: z.array(z.object({ skuId: z.string(), caption: z.string() })).min(1).max(4)
      })
    ).min(2).max(6),
    footnote: z.string().optional()
  }).optional(),
  unboxedPair: z.object({
    sectionHeader: z.string().optional(),
    items: z.array(
      z.object({
        index: z.number().int().min(1).max(30),
        skuId: z.string(),
        name: z.string(),
        spec: z.string().optional(),
        rank: TierRankSchema.optional(),
        rows: z.array(z.object({ label: z.string(), segments: RichLineSchema })).min(2).max(4),
        verdictStrip: z.string().optional()
      })
    ).min(1).max(2)
  }).optional(),
  editorialCover: z.object({
    bgTone: z.enum(["ivory", "alabaster"]).default("alabaster"),
    kicker: z.string().optional(),
    titleLines: z.array(z.string()).min(1).max(2),
    subtitle: z.string().optional(),
    items: z.array(
      z.object({
        skuId: z.string(),
        tag: z.string(),
        tagBg: z.string(),
        subLabel: z.string().optional()
      })
    ).min(2).max(5),
    ladderNote: z.string().optional()
  }).optional(),
  editorialCard: z.object({
    bgTone: z.enum(["ivory", "alabaster"]).default("alabaster"),
    indexLabel: z.string().optional(),
    skuId: z.string(),
    name: z.string(),
    spec: z.string(),
    badge: z.string(),
    badgeBg: z.string(),
    rows: z.array(z.object({ label: z.string(), segments: RichLineSchema })).min(2).max(4),
    cautionInline: z.string().optional()
  }).optional(),
  // === TPL06: Viral Hook / Help-Bait Poster / Cart Judge / Discussion Wall (Cluster C/V) ===
  viralHookCover: z.object({
    surface: z.enum(["warm_paper", "stark_white", "obsidian_alert", "soft_cream"]).default("warm_paper"),
    kicker: z.string().optional(),
    badgeText: z.string().optional(),
    headlineLines: z.array(RichLineSchema).min(1).max(4),
    subPoints: z.array(z.string()).max(4).optional(),
    heroSkuId: z.string().optional(),
    productPlacement: z.enum(["below_headline", "bottom"]).default("below_headline"),
    scenePath: z.string().optional(),
    quoteBubble: z.string().optional(),
    footerBait: z.string().optional()
  }).optional(),
  cartJudgePage: z.object({
    surface: z.enum(["warm_paper", "stark_white", "soft_cream"]).default("stark_white"),
    title: z.string(),
    subtitle: z.string().optional(),
    items: z.array(
      z.object({
        skuId: z.string().optional(),
        name: z.string(),
        spec: z.string().optional(),
        verdict: z.enum(["\u7559", "\u5220", "\u6362", "\u907F\u96F7", "\u51B2", "\u614E"]),
        oneLiner: z.string(),
        detail: z.string()
      })
    ).min(2).max(4),
    footerNote: z.string().optional()
  }).optional(),
  discussionWallPage: z.object({
    surface: z.enum(["warm_paper", "stark_white", "soft_cream"]).default("warm_paper"),
    title: z.string(),
    subtitle: z.string().optional(),
    items: z.array(
      z.object({
        tag: z.string().optional(),
        question: z.string(),
        answer: RichLineSchema
      })
    ).min(2).max(4),
    bottomBait: z.string().optional()
  }).optional(),
  // === TPL07: Cluster D Red-Brown / Charcoal 3-Word-Tag PK Strip ===
  pkCover: z.object({
    surface: z.enum(["warm_paper", "stark_white", "slate_studio"]).default("stark_white"),
    minimalHero: z.boolean().optional(),
    kicker: z.string().optional(),
    stripTitle: z.string(),
    stripTone: z.enum(["black", "brick_red", "espresso"]).default("black"),
    threeTags: z.array(z.string()).max(3).optional(),
    scenePath: z.string().optional(),
    scenePosition: z.string().optional(),
    contenders: z.array(
      z.object({
        skuId: z.string().optional(),
        name: z.string(),
        badge: z.string(),
        tone: z.enum(["red", "amber", "blue", "gray", "dark"]).default("dark"),
        caption: z.string().optional(),
        specTag: z.string().optional(),
        highlightStat: z.string().optional()
      })
    ).max(3).optional(),
    footerHook: z.string().optional()
  }).optional(),
  pkVerdictPage: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    accentTone: z.enum(["black", "brick_red", "espresso"]).default("brick_red"),
    columns: z.array(
      z.object({
        skuId: z.string().optional(),
        name: z.string(),
        verdictTag: z.string(),
        verdictTone: z.enum(["red", "amber", "green", "gray", "dark"]).default("dark"),
        rows: z.array(z.object({ label: z.string(), text: z.string() })).min(2).max(4)
      })
    ).min(2).max(3),
    bottomConclusion: z.string()
  }).optional(),
  // === TPL08: Native Raw Mobile Notes / Photo Caption / Help Card ===
  nativeRawSlide: z.object({
    mode: z.enum(["memo_raw", "photo_caption", "help_card"]),
    paperTone: z.enum(["white", "warm_memo", "dark_photo", "light_photo"]).default("white"),
    cleanPhoto: z.boolean().optional(),
    dateStamp: z.string().optional(),
    headline: z.string().default(""),
    subHeadline: z.string().optional(),
    lines: z.array(RichLineSchema).max(10).optional(),
    heroSkuId: z.string().optional(),
    secondarySkuId: z.string().optional(),
    extraSkuIds: z.array(z.string()).max(3).optional(),
    scenePath: z.string().optional(),
    scenePosition: z.string().optional(),
    stickerTag: z.string().optional(),
    bottomCaption: z.string().optional()
  }).optional(),
  // === TPL09: Unboxed Multi-Bottle Sticker Collage ===
  stickerCollageSlide: z.object({
    bgTone: z.enum(["clean_white", "warm_cream", "charcoal_pop"]).default("warm_cream"),
    headline: z.string(),
    highlightWord: z.string().optional(),
    subTag: z.string().optional(),
    scenePath: z.string().optional(),
    scenePosition: z.string().optional(),
    items: z.array(z.object({
      skuId: z.string().optional(),
      scenePath: z.string().optional(),
      scenePosition: z.string().optional(),
      name: z.string(),
      stickerText: z.string(),
      stickerKind: z.enum(["red_x", "green_check", "yellow_tape", "black_tag"]).default("yellow_tape"),
      rotateDeg: z.number().min(-14).max(14).default(-6),
      shortNote: z.string().optional()
    })).min(1).max(6),
    bottomPunch: z.string().optional()
  }).optional(),
  // === TPL10: Benchmark White Canvas + Crisp Black/Red Banner Hero (芝士 / 摸鱼的Ep) ===
  bannerHeroSlide: z.object({
    variant: z.enum([
      "zhishi_black_banner",
      "zhishi_red_mid_banner",
      "ep_red_top_compare",
      "zhishi_qa_cover"
    ]),
    bannerLines: z.array(z.string().min(1)).min(1).max(3),
    bannerTone: z.enum(["black", "crimson_red", "deep_red"]).default("black"),
    skuIds: z.array(z.string().min(1)).min(0).max(3).default([]),
    skuCaptions: z.array(z.string()).optional(),
    dossierHeader: z.string().optional(),
    dossierRows: z.array(z.object({
      label: z.string().min(1),
      value: z.string().min(1)
    })).max(8).optional(),
    qaSubtitle: z.string().optional(),
    qaSummaryBox: z.string().optional(),
    qaFirstQuestion: z.string().optional()
  }).optional(),
  // === TPL01 Benchmark Extensions: 甄嬛 / 比格 Authentic iOS Memo Skins ===
  benchmarkMemoSlide: z.object({
    variant: z.enum([
      "zhenhuan_memo_cover",
      "zhenhuan_formula_cover",
      "zhenhuan_memo_inner",
      "bige_qa_cover",
      "bige_qa_inner"
    ]),
    navTitle: z.string().optional(),
    headlineLines: z.array(z.string().min(1)).max(3).optional(),
    subBannerBlack: z.string().optional(),
    introParagraphs: z.array(RichLineSchema).max(4).optional(),
    skuIds: z.array(z.string().min(1)).max(4).optional(),
    skuColumnHeaders: z.array(z.string()).max(4).optional(),
    skuSideTags: z.array(z.string()).max(4).optional(),
    formulaRows: z.array(z.object({
      title: z.string().min(1),
      skuIds: z.array(z.string().min(1)).min(1).max(4),
      caption: z.string().optional()
    })).max(4).optional(),
    sections: z.array(z.object({
      heading: z.string().optional(),
      headingHighlight: z.enum(["yellow", "pink", "blue", "mint", "none"]).optional(),
      paragraphs: z.array(RichLineSchema).min(1).max(6),
      inlineSkuIds: z.array(z.string().min(1)).max(3).optional()
    })).max(6).optional(),
    closingParagraphs: z.array(RichLineSchema).max(3).optional()
  }).optional(),
  // === TPL11: 摸鱼的Ep Native Cards (Yellow Help / White Tier Rank / Caramel Review) ===
  epNativeCardSlide: z.object({
    variant: z.enum([
      "ep_yellow_help_cover",
      "ep_tier_rank_cover",
      "ep_tier_rank_page",
      "ep_white_caramel_card"
    ]),
    headlineLines: z.array(z.string().min(1)).max(4).optional(),
    accentHighlightLines: z.array(z.number().int().min(0)).optional(),
    stickerLabel: z.string().optional(),
    skuIds: z.array(z.string().min(1)).max(6).optional(),
    productTitle: z.string().optional(),
    commentaryLines: z.array(RichLineSchema).max(8).optional(),
    tierRows: z.array(z.object({
      rank: z.enum(["\u592F", "\u9876\u7EA7", "\u4EBA\u4E0A\u4EBA", "NPC", "\u62C9\u5B8C\u4E86"]),
      skuIds: z.array(z.string().min(1)).min(1).max(3),
      title: z.string().min(1),
      verdict: z.string().min(1)
    })).max(6).optional(),
    footerNote: z.string().optional()
  }).optional(),
  // === TPL_BLUEPRINT: Decoupled Declarative Style Blueprint Slide ===
  blueprintSlide: z.object({
    styleId: z.string().trim().min(1),
    layoutKind: z.string().trim().min(1).superRefine((val, ctx) => {
      if (!isKnownLayoutKind(val)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Unknown slide layoutKind "${val}". Known layouts: ${listKnownLayoutKinds().join(", ")}.`
        });
      }
    }),
    chromeMode: z.enum(["none", "ios_clean", "poster_borderless", "quote_card"]).default("ios_clean"),
    showEditorialTopbar: z.boolean().optional(),
    canvas: z.object({
      backgroundHex: z.string().optional(),
      surfaceHex: z.string().optional(),
      accentHex: z.string().optional(),
      headlineColorHex: z.string().optional(),
      bannerTone: z.enum(["black", "deep_red", "crimson_red", "custom_accent", "none"]).optional()
    }).optional(),
    navTitle: z.string().optional(),
    headlineLines: z.array(z.string().min(1)).max(5).optional(),
    accentHighlightLines: z.array(z.number().int().min(0)).optional(),
    subBanner: z.string().optional(),
    stickerLabel: z.string().optional(),
    quoteMarkText: z.string().optional(),
    introParagraphs: z.array(RichLineSchema).max(5).optional(),
    coverBottomParagraphs: z.array(RichLineSchema).max(3).optional(),
    bannerPedestal: z.enum(["none", "cream_pedestal"]).optional(),
    caramelCleanProse: z.boolean().optional(),
    visualModule: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("routine_strip"),
        title: z.string().optional(),
        steps: z.array(
          z.object({
            skuId: z.string().min(1),
            label: z.string().min(1),
            subLabel: z.string().optional()
          })
        ).min(2).max(4)
      }),
      z.object({
        kind: z.literal("dual_vs_compare"),
        badge: z.string().optional(),
        singleHeroMode: z.boolean().optional(),
        left: z.object({
          skuId: z.string().min(1),
          title: z.string().min(1),
          tags: z.string().optional()
        }),
        right: z.object({
          skuId: z.string().min(1),
          title: z.string().min(1),
          tags: z.string().optional()
        })
      }),
      z.object({
        kind: z.literal("checklist_box"),
        title: z.string().min(1),
        items: z.array(
          z.object({
            lead: z.string().optional(),
            text: RichLineSchema
          })
        ).min(2).max(5)
      }),
      z.object({
        kind: z.literal("qa_callout"),
        title: z.string().optional(),
        tone: z.enum(["soft_gray", "sage"]).default("soft_gray"),
        rows: z.array(
          z.object({
            lead: z.string().optional(),
            text: RichLineSchema
          })
        ).min(1).max(4)
      }),
      z.object({
        kind: z.literal("inline_photo"),
        scenePath: z.string().min(1),
        caption: z.string().optional(),
        heightPx: z.number().int().min(200).max(560).optional(),
        shotRole: z.string().optional(),
        objectPosition: z.string().optional(),
        placement: z.enum(["top", "bottom"]).optional()
      }),
      z.object({
        kind: z.literal("sku_anchor"),
        skuId: z.string().min(1),
        caption: z.string().optional(),
        heightPx: z.number().int().min(200).max(460).optional()
      })
    ]).optional(),
    skuIds: z.array(z.string().min(1)).max(16).optional(),
    skuCaptions: z.array(z.string()).max(6).optional(),
    skuColumnHeaders: z.array(z.string()).max(4).optional(),
    skuSideTags: z.array(z.string()).max(4).optional(),
    scenePath: z.string().optional(),
    heroImagePath: z.string().optional(),
    heroImageFit: z.enum(["contain", "cover"]).optional(),
    heroImageHeightPx: z.number().int().min(180).max(960).optional(),
    bannerStyle: z.enum(["bleed_top", "floating_inset"]).optional(),
    hideBottomFooter: z.boolean().optional(),
    headlineFontWeight: z.union([z.literal(600), z.literal(700), z.literal(900)]).optional(),
    headlineFontFamily: z.enum(["sans", "serif"]).optional(),
    headlineFontSizePx: z.number().int().min(32).max(88).optional(),
    sectionHeadingFontSizePx: z.number().int().min(24).max(52).optional(),
    brandFooterWordmark: z.string().optional(),
    headerOrnament: z.boolean().optional(),
    quadrantSpec: z.object({
      mode: z.enum(["crosshair_4q", "l_axis"]),
      axisLabels: z.object({
        top: z.string().optional(),
        bottom: z.string().optional(),
        left: z.string().optional(),
        right: z.string().optional()
      }),
      items: z.array(z.object({
        title: z.string().min(1),
        pills: z.array(z.string()).max(3),
        skuId: z.string().min(1),
        leaderPill: z.string().optional()
      })).min(2).max(4),
      footerWordmark: z.string().optional(),
      bannerTextHex: z.string().optional()
    }).optional(),
    arrowRows: z.array(z.object({
      benefitLines: z.array(z.string()).min(1).max(3),
      brandLabel: z.string().min(1),
      skuName: z.string().min(1),
      skuId: z.string().min(1)
    })).min(2).max(5).optional(),
    dualCards: z.array(z.object({
      titleLines: z.array(z.string()).min(1).max(3),
      skuId: z.string().min(1),
      audienceLabel: z.string().optional(),
      audienceText: z.string().min(1),
      bottomPill: z.string().min(1)
    })).length(2).optional(),
    qaDirectory: z.object({
      cardBgHex: z.string().min(4),
      cardTextHex: z.string().min(4),
      questions: z.array(z.string().min(1)).min(1).max(5)
    }).optional(),
    brushGrid: z.object({
      items: z.array(z.object({
        benefitTag: z.string().min(1),
        skuName: z.string().min(1),
        nameColorHex: z.string().optional(),
        skuId: z.string().min(1)
      })).min(2).max(9),
      footerWordmark: z.string().optional()
    }).optional(),
    xmindTree: z.object({
      mode: z.enum(["pairing", "attribute_compare"]),
      braceTone: z.enum(["ink_black", "chromatic", "blue", "orange"]),
      nodeStyle: z.enum(["gray_filled", "outlined"]),
      branches: z.array(z.object({
        badge: z.string().optional(),
        label: z.string().min(1),
        formulaLines: z.array(z.string()).optional(),
        attrs: z.array(z.object({ key: z.string(), value: z.string() })).optional(),
        skuIds: z.array(z.string().min(1)).min(1).max(4)
      })).min(1).max(6)
    }).optional(),
    swimlanes: z.array(z.object({
      pillLabel: z.string().min(1),
      benefitLines: z.array(z.string()).min(1).max(3),
      skuIds: z.array(z.string().min(1)).min(1).max(5)
    })).min(2).max(6).optional(),
    flatlayRibbon: z.object({
      ribbonLines: z.array(z.string().min(1)).min(1).max(3),
      skuIds: z.array(z.string().min(1)).min(3).max(9)
    }).optional(),
    mirrorGridItems: z.array(z.object({
      eyebrow: z.string().min(1),
      review: z.string().min(1),
      skuId: z.string().min(1),
      title: z.string().min(1)
    })).min(1).max(6).optional(),
    darkCocoaItems: z.array(z.object({
      skuId: z.string().min(1),
      brandItalic: z.string().min(1),
      title: z.string().min(1),
      kvs: z.array(z.object({ label: z.string().min(1), value: z.string().min(1) })).min(1).max(3)
    })).min(1).max(5).optional(),
    swatchCells: z.array(z.object({
      scenePath: z.string().min(1),
      label: z.string().min(1)
    })).min(2).max(4).optional(),
    monologueSpec: z.object({
      titleStyle: z.enum(["bracket", "solid_pill", "inherited_bar"]),
      subtitle: z.string().optional(),
      headerBarTitle: z.string().optional(),
      innerTheme: z.enum(["default", "blush_gradient", "slate_clean"]).optional(),
      skuId: z.string().optional(),
      skuTitle: z.string().optional(),
      lines: z.array(z.string().min(1)).min(1).max(12),
      footerWordmark: z.string().optional()
    }).optional(),
    fanqieBrandCard: z.object({
      brandLabel: z.string().min(1),
      verdictHeader: z.string().min(1),
      skuId: z.string().min(1),
      skuTitle: z.string().min(1),
      skuSubtitle: z.string().optional(),
      paragraphs: z.array(RichLineSchema).min(1).max(6),
      visualInset: z.object({
        kind: z.enum(["texture_meter", "barrier_diagram", "usage_steps", "photo_swatch"]),
        caption: z.string().min(1),
        imageUrl: z.string().optional(),
        metrics: z.array(z.object({ label: z.string().min(1), score: z.number().int().min(1).max(5) })).min(2).max(4)
      }).optional()
    }).optional(),
    fanqieQaCard: z.object({
      mode: z.enum(["qa_directory_answer", "brace_buying_card", "banner_single_memo"]),
      questionHeader: z.string().min(1),
      skuId: z.string().optional(),
      blocks: z.array(z.object({
        tag: z.string().optional(),
        tone: z.enum(["pink", "yellow", "blue", "purple", "orange", "none"]).optional(),
        paragraphs: z.array(RichLineSchema).min(1).max(6)
      })).min(1).max(6)
    }).optional(),
    bannerPosition: z.enum(["top", "middle"]).optional(),
    coverBottomPills: z.array(z.object({
      text: z.string().min(1),
      bgHex: z.string().min(4)
    })).max(2).optional(),
    mintQaCard: z.object({
      questions: z.array(z.string().min(1)).min(1).max(5)
    }).optional(),
    hideMirrorHeader: z.boolean().optional(),
    iosNotesTierStyle: z.boolean().optional(),
    iosNotesShowTopChrome: z.boolean().optional(),
    pureProseFlow: z.boolean().optional(),
    cleanStudioShadow: z.boolean().optional(),
    centeredCaramel: z.boolean().optional(),
    // v5.0 declarative per-slide visual knobs (replaces hardcoded cfg.styleId checks in renderer)
    memoHeadingVariant: z.enum(["default_ios", "yellow_check_pastel_pill", "bige_blue_pill", "keycap_qa_ios"]).optional(),
    dossierFilingMode: z.boolean().optional(),
    bannerSingleLineLarge: z.boolean().optional(),
    coverBottleScale: z.number().min(0.75).max(1.45).optional(),
    coverPillFontSizePx: z.number().int().min(20).max(46).optional(),
    posterDisplayScale: z.number().min(0.85).max(1.45).optional(),
    yellowHelpShowBottomDash: z.boolean().optional(),
    tierShelfieDepth: z.boolean().optional(),
    qaDirectoryBoldHeader: z.boolean().optional(),
    quadrantBannerLarge: z.boolean().optional(),
    vividQaHighlightColors: z.boolean().optional(),
    // v5.1 declarative renderer knobs (0 hardcoded cfg.styleId checks)
    bannerVisualVariant: z.enum(["default", "fanqie_green_inset", "zhishi_mid_stepped"]).optional(),
    yellowHelpCleanNoBox: z.boolean().optional(),
    coverGrayIntroCard: z.boolean().optional(),
    tierQuoteCloseMode: z.boolean().optional(),
    xmindFanqieBraceStyle: z.boolean().optional(),
    strokedBottomLabel: z.string().optional(),
    dualPhotoSplit: z.object({
      leftPath: z.string().min(1),
      rightPath: z.string().min(1),
      leftLabel: z.string().optional(),
      rightLabel: z.string().optional()
    }).optional(),
    assetSlotId: z.string().optional(),
    dossierHeader: z.string().optional(),
    dossierRows: z.array(z.object({ label: z.string().min(1), value: z.string().min(1) })).max(6).optional(),
    nmpaFiling: z.object({
      officialProductName: z.string().min(1),
      filingNo: z.string().min(4),
      filingType: z.string().optional(),
      registrantLabel: z.string().optional(),
      registrant: z.string().optional(),
      registrantAddress: z.string().optional(),
      manufacturer: z.string().optional(),
      origin: z.string().optional(),
      highlightActives: z.array(z.string()).max(8).optional(),
      ingredients: z.array(z.string().min(1)).min(6).max(60)
    }).optional(),
    quoteHeroCard: z.boolean().optional(),
    formulaRows: z.array(z.object({
      title: z.string().min(1),
      skuIds: z.array(z.string().min(1)).min(1).max(4),
      caption: z.string().optional()
    })).max(4).optional(),
    sections: z.array(z.object({
      heading: z.string().optional(),
      headingHighlight: z.enum(["yellow", "pink", "blue", "mint", "purple", "gray", "none"]).optional(),
      headingFontSizePx: z.number().int().min(24).max(52).optional(),
      headingStyle: z.enum(["inline_pill", "full_banner_gray", "full_banner_lavender", "full_banner_blue", "full_banner_mint", "bare_orange", "underlined_bold"]).optional(),
      paragraphs: z.array(RichLineSchema).min(1).max(8),
      inlineSkuIds: z.array(z.string().min(1)).max(3).optional(),
      inlineSkuTitle: z.string().optional(),
      inlineSkuNote: z.string().optional(),
      inlineSkuMode: z.enum(["spotlight_card", "centered_large", "strip", "split_left", "plain_plus_strip"]).optional()
    })).max(8).optional(),
    closingBoxTone: z.enum(["left_border", "sage_box", "pastel_blue", "pastel_yellow", "pastel_pink", "none"]).optional(),
    photoFullBleed: z.boolean().optional(),
    tierTextOnly: z.boolean().optional(),
    tierRows: z.array(z.object({
      rank: z.enum(["\u592F", "\u9876\u7EA7", "\u4EBA\u4E0A\u4EBA", "NPC", "\u62C9\u5B8C\u4E86"]),
      skuIds: z.array(z.string().min(1)).max(3),
      title: z.string().min(1),
      verdict: z.string().min(1)
    })).max(6).optional(),
    checklistCards: z.array(z.object({
      badge: z.string().min(1),
      title: z.string().min(1),
      bullets: z.array(RichLineSchema).min(1).max(5),
      tip: z.string().optional()
    })).max(5).optional(),
    closingCallout: z.object({
      label: z.string().optional(),
      paragraphs: z.array(RichLineSchema).min(1).max(3)
    }).optional(),
    footerNote: z.string().optional()
  }).optional()
});
var BodyCopyIRSchema = z.object({
  copyTemplate: CopyTemplateSchema,
  leadingDash: z.boolean().default(false),
  blankLineMode: z.enum(["tab_spacer", "none"]).default("tab_spacer"),
  intro: z.string().optional(),
  paragraphs: z.array(z.string()).default([]),
  hashtags: z.array(z.string()).min(0).max(15)
});
var CommentKitSchema = z.object({
  pinnedComment: z.object({
    archetype: z.enum([
      "provocation",
      "cliffhanger",
      "relatable_rant",
      "value_add",
      "discussion_prompt",
      "experience_guide"
    ]),
    text: z.string().min(4)
  }),
  faqReplies: z.array(
    z.object({
      question: z.string().min(2),
      reply: z.string().min(4)
    })
  ).min(1).max(6).optional()
});
var BenchmarkLockSchema = z.object({
  benchmarkXhsUserId: z.string().trim().min(1),
  benchmarkNickname: z.string().trim().min(1),
  routeId: z.string().trim().min(1),
  coverTemplateId: VisualTemplateSchema,
  coverSubVariant: z.string().trim().min(1),
  innerTemplateId: VisualTemplateSchema,
  innerSubVariant: z.string().trim().min(1)
});
var NoteIRSchema = z.object({
  noteId: z.string(),
  title: z.string(),
  accountName: z.string(),
  visualTemplate: VisualTemplateSchema,
  subVariant: z.string(),
  benchmarkLock: BenchmarkLockSchema.optional(),
  theme: z.object({
    accent: z.enum(["orange", "amber", "blue", "purple", "pink", "red", "mint"]).default("orange"),
    autoFromSku: z.string().optional(),
    highlightStyle: z.enum(["soft_pastel", "ios_classic", "single_orange", "feishu_dual"]).default("ios_classic"),
    antiFingerprintSeed: z.number().int().default(1001),
    startTime: z.string().default("14:21"),
    startBattery: z.number().int().min(30).max(98).default(86),
    paddingX: z.number().int().min(48).max(88).default(62),
    chromeMode: z.enum(["ios", "pure", "minimal"]).optional()
  }),
  slides: z.array(SlideIRSchema).min(1).max(12),
  bodyCopy: BodyCopyIRSchema,
  commentKit: CommentKitSchema.optional(),
  metadata: z.object({
    targetProducts: z.array(z.string()),
    baselineRefIds: z.array(z.string()).optional(),
    notes: z.string().optional(),
    topicId: z.string().optional(),
    bloggerId: z.string().optional(),
    bloggerName: z.string().optional(),
    variantRole: z.enum(["A", "B", "C"]).optional(),
    selectionOrigin: z.enum(["hermes_auto", "operator_override", "self_style_fallback"]).optional(),
    operatorStyleOverride: z.string().optional(),
    hookType: z.string().optional(),
    contentArchetype: z.enum([
      "myth_bust_correction",
      "dual_sku_pk",
      "single_sku_deep_review",
      "ingredient_decision_guide",
      "routine_step_tutorial",
      "curated_rank_list",
      "pain_qa_diagnosis",
      "version_upgrade_audit"
    ]).optional(),
    interactionGoal: z.enum(["comment_debate", "save_utility", "search_intent"]).optional(),
    slotRole: z.enum(["positioning_anchor", "wild_viral_breakout", "commercial_shell_borrow"]).optional(),
    avoidAcid: z.boolean().optional(),
    noFaceAdapted: z.boolean().optional(),
    adRiskLevel: z.enum(["clean", "gray_zone"]).optional(),
    requiresManualReview: z.boolean().optional(),
    mixBucket: z.string().optional(),
    publishSlot: z.string().optional(),
    altTitles: z.array(z.string()).optional(),
    coverVisualType: z.enum(["product_bottle", "multi_collage", "real_scene", "pure_text"]).optional(),
    slideBand: z.enum(["micro_1_3", "standard_4_6", "deep_7_plus"]).optional(),
    noteIntent: z.enum(["help_seek", "rant_review", "tutorial_sop"]).optional(),
    trafficThesis: z.string().optional(),
    commentPlaybook: z.string().optional()
  }).optional()
});

// src/engine/copy-formatter.ts
function formatBodyCopy(copy) {
  const sep = copy.blankLineMode === "tab_spacer" ? "\n	\n" : "\n\n";
  const tags = copy.hashtags.map((t) => {
    const clean = t.trim().replace(/^#+/, "").replace(/\[话题\]#?$/, "");
    return clean ? `#${clean}[\u8BDD\u9898]#` : "";
  }).filter(Boolean).join(" ");
  if (copy.copyTemplate === "T0") {
    if (copy.leadingDash) {
      return tags ? `-
	
${tags}` : "-";
    }
    return tags;
  }
  const parts = [];
  if (copy.leadingDash) parts.push("-");
  if (copy.intro && copy.intro.trim()) parts.push(copy.intro.trim());
  for (const p of copy.paragraphs) {
    const trimmed = p.trim();
    if (trimmed) parts.push(trimmed);
  }
  let bodyText = "";
  if (copy.leadingDash && parts[0] === "-") {
    const rest = parts.slice(1).join(sep);
    bodyText = rest ? `-
${rest}` : "-";
  } else {
    bodyText = parts.join(sep);
  }
  if (!bodyText) return tags;
  if (!tags) return bodyText;
  return `${bodyText}${sep}${tags}`;
}
export {
  NoteIRSchema,
  formatBodyCopy
};
