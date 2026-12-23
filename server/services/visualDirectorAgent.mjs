import { callChatCompletionWithMeta, extractJsonObject } from './llmService.mjs';
import {
  CARD_TEMPLATES,
  isValidCardTemplateId,
  renderDualVerticalCollage,
  renderHtmlCardToImage,
} from './visualCardRenderer.mjs';
import { applyForbiddenWordReplacements } from './xhsForbiddenWordsService.mjs';
import { isDeepKnowledgeTopic } from './contentResearchAgent.mjs';
import { recordEvolutionSample } from './aiEvolutionService.mjs';
import { resolveLocalUploadPath } from '../mediaUpload.mjs';
import { generateAiImageAsset } from './aiImageGenService.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';
import fs from 'node:fs';

const TEMPLATE_META_MAP = new Map(CARD_TEMPLATES.map((t) => [t.id, t]));

function canUseLlm(llmConfig) {
  return Boolean(
    llmConfig?.enabled &&
      (String(llmConfig?.geminiApiKey || '').trim() || String(llmConfig?.apiKey || '').trim())
  );
}

export function getTemplateLabel(templateId) {
  if (templateId === 'raw_only' || templateId === 'none' || !templateId) return '纯实拍原图';
  if (templateId === 'collage_2') return '双格实拍拼图';
  return TEMPLATE_META_MAP.get(templateId)?.label || templateId;
}

function sanitizeCardText(text, opts = {}) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  const res = applyForbiddenWordReplacements(raw, opts);
  return String(res?.text ?? raw).trim();
}

function sanitizeCardPayload(payload = {}, { db = null, org = null, adBrief = null } = {}) {
  const fwOpts = { db, org, adBrief };
  const cleanLines = (Array.isArray(payload.lines) ? payload.lines : [])
    .map((l) => sanitizeCardText(l, fwOpts))
    .filter(Boolean)
    .slice(0, 7);
  const cleanItems = (Array.isArray(payload.items) ? payload.items : [])
    .map((it) => {
      if (!it || typeof it !== 'object') return null;
      return {
        name: sliceChars(sanitizeCardText(it.name || it.title || '', fwOpts), 0, 16),
        note: sliceChars(sanitizeCardText(it.note || '', fwOpts), 0, 34),
      };
    })
    .filter(Boolean)
    .slice(0, 4);
  return {
    title: sliceChars(sanitizeCardText(payload.title || '重点整理', fwOpts), 0, 26),
    subtitle: sliceChars(sanitizeCardText(payload.subtitle || '', fwOpts), 0, 40),
    lines: cleanLines,
    ...(cleanItems.length > 0 ? { items: cleanItems } : {}),
    listStyle: payload.listStyle === 'steps' ? 'steps' : 'bullets',
    photoCaption: sliceChars(sanitizeCardText(payload.photoCaption || '', fwOpts), 0, 36),
    quantChips: (Array.isArray(payload.quantChips) ? payload.quantChips : [])
      .map((c) => sanitizeCardText(c, fwOpts))
      .filter(Boolean)
      .slice(0, 6),
    ...(payload.dateLabel ? { dateLabel: sliceChars(String(payload.dateLabel), 0, 24) } : {}),
    ...(payload.colPair ? { colPair: sanitizeCardText(payload.colPair, fwOpts) } : {}),
    ...(payload.colUsage ? { colUsage: sanitizeCardText(payload.colUsage, fwOpts) } : {}),
    ...(payload.colSummary ? { colSummary: sanitizeCardText(payload.colSummary, fwOpts) } : {}),
    ...(payload.authorHandle ? { authorHandle: String(payload.authorHandle).trim() } : {}),
  };
}

function resolveTemplateFromHintText(text) {
  const s = String(text || '');
  if (/苹果备忘录|iOS\s*备忘录|备忘录.*图文|黄标备忘录/i.test(s)) return 'apple_notes_rich';
  if (/灰卡|无顶栏备忘录/.test(s)) return 'ios_memo_grey';
  if (/三栏|公式卡/.test(s)) return 'three_col_formula';
  if (/红黑|成分封面/.test(s)) return 'red_black_ingredient';
  if (/四宫格|2x2|2×2/.test(s)) return 'equal_quad_grid';
  if (/大字报|挑事/.test(s)) return 'provocation_poster';
  if (/还原原图|纯实拍|不要文字|去掉文字|无文字/.test(s)) return 'raw_only';
  return '';
}

function buildFallbackSlides({
  coverTemplateId,
  title,
  subtitle,
  isDeepGuide,
  aiContentMaterial,
  factPack,
  submissionImages,
  officialImages,
  planItem,
}) {
  const allCandidatePhotos = [...submissionImages, ...officialImages].filter(Boolean);
  const sections = Array.isArray(aiContentMaterial?.sections) ? aiContentMaterial.sections : [];
  const summaryBullets = sections.length > 0
    ? sections
        .flatMap((s) => (Array.isArray(s.points) ? s.points.slice(0, 2) : []))
        .map((p) => sliceChars(String(p || '').trim(), 0, 44))
        .filter(Boolean)
        .slice(0, 5)
    : [
        ...(Array.isArray(factPack?.counterIntuitiveTips) ? factPack.counterIntuitiveTips : []),
        ...(Array.isArray(factPack?.quantitativeParams) ? factPack.quantitativeParams : []),
      ]
        .map((p) => sliceChars(String(p || '').trim(), 0, 44))
        .filter(Boolean)
        .slice(0, 5);

  if (coverTemplateId === 'raw_only' && submissionImages.length > 0) {
    return submissionImages.slice(0, 6).map((_, idx) => ({
      slideId: `slide-${idx + 1}`,
      role: idx === 0 ? 'cover' : 'raw_photo',
      source: 'raw_photo',
      templateId: 'none',
      photoIndex: idx,
      directorReason: idx === 0 ? '按账号偏好直接保留纯实拍原图作首图' : '保留真实实拍细节图，不加文字遮挡',
      embeddedPhotoIndexes: [],
      title: '',
      subtitle: '',
      lines: [],
      listStyle: 'bullets',
      photoCaption: '',
    }));
  }

  const effectiveCoverTemplate = isValidCardTemplateId(coverTemplateId)
    ? coverTemplateId
    : 'apple_notes_rich';

  const slides = [];
  const embedCount =
    effectiveCoverTemplate === 'apple_notes_rich'
      ? Math.min(2, allCandidatePhotos.length)
      : allCandidatePhotos.length > 0
        ? 1
        : 0;
  const embeddedPhotoIndexes = Array.from({ length: embedCount }, (_, i) => i);

  slides.push({
    slideId: 'slide-1',
    role: 'cover',
    source: 'code_card',
    templateId: effectiveCoverTemplate,
    directorReason:
      effectiveCoverTemplate === 'apple_notes_rich'
        ? isDeepGuide
          ? '科普/指南类采用苹果备忘录图文混排首图，一眼抓重点并保留真实图感'
          : '采用苹果备忘录图文混排风格，亲切耐看且信息密度高'
        : `结合当前「${planItem?.label || '内容风格'}」匹配「${getTemplateLabel(effectiveCoverTemplate)}」首图`,
    embeddedPhotoIndexes,
    title: sliceChars(title || '重点整理', 0, 24),
    subtitle: sliceChars(subtitle || (isDeepGuide ? '核心结论与避坑速查' : ''), 0, 32),
    lines: summaryBullets.length > 0 ? summaryBullets : [sliceChars(title, 0, 30)],
    listStyle: isDeepGuide ? 'steps' : 'bullets',
    photoCaption: embeddedPhotoIndexes.length > 0 ? '实拍参考图' : '',
  });

  // For deep guides with few real photos, auto-plan 1 continuation Apple Notes detail card
  if (isDeepGuide && submissionImages.length <= 1 && sections.length >= 2) {
    const sec2 = sections[1];
    const sec2Lines = (Array.isArray(sec2?.points) ? sec2.points : [])
      .map((p) => sliceChars(String(p || '').trim(), 0, 48))
      .filter(Boolean)
      .slice(0, 6);
    if (sec2Lines.length >= 2) {
      slides.push({
        slideId: 'slide-2',
        role: 'detail_card',
        source: 'code_card',
        templateId:
          effectiveCoverTemplate === 'provocation_poster' ? 'apple_notes_rich' : effectiveCoverTemplate,
        directorReason: '干货指南实拍图较少，自动补 1 张分页要点卡承接步骤/分层明细',
        embeddedPhotoIndexes: [],
        title: sliceChars(sec2.heading || '进阶用法与注意', 0, 22),
        subtitle: '建议收藏对照看',
        lines: sec2Lines,
        listStyle: 'steps',
        photoCaption: '',
      });
    }
  }

  // Keep all submitted real photos untouched as clean slides
  submissionImages.slice(0, 4).forEach((_, idx) => {
    if (slides.length >= 6) return;
    slides.push({
      slideId: `slide-${slides.length + 1}`,
      role: 'raw_photo',
      source: 'raw_photo',
      templateId: 'none',
      photoIndex: idx,
      directorReason: '保留博主实拍原图，0 文字无遮挡增强真实可信度',
      embeddedPhotoIndexes: [],
      title: '',
      subtitle: '',
      lines: [],
      listStyle: 'bullets',
      photoCaption: '',
    });
  });

  return slides.slice(0, 6);
}

export async function planVisualStoryboard({
  topic = null,
  task = null,
  post = null,
  creator = null,
  org = null,
  planItem = null,
  geneCard = null,
  factPack = null,
  aiContentMaterial = null,
  submissionImages = [],
  contentFormat = 'image_post',
  llmConfig = null,
  useLlm = true,
} = {}) {
  const preferredRaw = String(creator?.preferredCoverTemplate || '').trim();
  const lockedTemplate =
    preferredRaw === 'raw_only'
      ? 'raw_only'
      : isValidCardTemplateId(preferredRaw)
        ? preferredRaw
        : '';

  const cleanSubImages = (Array.isArray(submissionImages) ? submissionImages : []).filter(Boolean);
  const officialImages = (Array.isArray(factPack?.productImageUrls) ? factPack.productImageUrls : []).filter(
    Boolean
  );
  const isDeepGuide =
    aiContentMaterial?.depthType === 'deep_guide' ||
    aiContentMaterial?.depthType === 'comparison' ||
    isDeepKnowledgeTopic({ topic, task, post });

  // Smart default cover template when creator preference is auto
  let defaultTemplate = 'apple_notes_rich';
  if (lockedTemplate) {
    defaultTemplate = lockedTemplate;
  } else if (isDeepGuide) {
    defaultTemplate = 'apple_notes_rich';
  } else if ((factPack?.matchedSkuNames || []).length >= 3) {
    defaultTemplate = 'equal_quad_grid';
  } else if (planItem?.kind === 'benchmark_style' && geneCard?.cardTemplateId && isValidCardTemplateId(geneCard.cardTemplateId)) {
    defaultTemplate = geneCard.cardTemplateId;
  } else if (geneCard?.visualTrack === 'raw_photos' && cleanSubImages.length >= 2) {
    defaultTemplate = 'raw_only';
  } else if (geneCard?.cardTemplateId && isValidCardTemplateId(geneCard.cardTemplateId)) {
    defaultTemplate = geneCard.cardTemplateId;
  }

  const baseBodyRange =
    geneCard?.bodyMode === 'zero_body' && !isDeepGuide
      ? [0, 0]
      : isDeepGuide
        ? [680, 1200]
        : Array.isArray(geneCard?.bodyCharRange) && geneCard.bodyCharRange[1] >= 120
          ? [Math.max(150, geneCard.bodyCharRange[0]), Math.max(320, geneCard.bodyCharRange[1])]
          : [220, 480];

  const baseBodyDepthMode =
    geneCard?.bodyMode === 'zero_body' && !isDeepGuide
      ? 'card_led_concise'
      : isDeepGuide
        ? 'deep_guide'
        : 'balanced';

  const baseTitle = String(topic?.suggestedTitleHook || topic?.title || post?.title || '重点整理').trim();
  const baseSubtitle = String(
    factPack?.matchedSkuNames?.[0] ||
      aiContentMaterial?.summary?.slice(0, 26) ||
      ''
  ).trim();

  let storyboard = {
    agentName: 'AI 视觉导演',
    coverTemplateId: defaultTemplate,
    lockedByCreatorPreference: Boolean(lockedTemplate),
    directorRationale: isDeepGuide
      ? `本篇属于深度科普/使用指南，选用「${getTemplateLabel(defaultTemplate)}」直观呈现核心要点，正文放开至 ${baseBodyRange[0]}~${baseBodyRange[1]} 字把原理、浓度分层、上手步骤和避坑讲透，与图卡互补不重复。`
      : `结合「${planItem?.label || '默认风格'}」与现有 ${cleanSubImages.length} 张实拍图，选用「${getTemplateLabel(defaultTemplate)}」作为视觉方案。`,
    bodyDepthMode: baseBodyDepthMode,
    targetBodyCharRange: baseBodyRange,
    writerStyleCue:
      defaultTemplate === 'apple_notes_rich'
        ? isDeepGuide
          ? '画面为手机「苹果备忘录」风，口吻亲切扎实、像成分党分享私藏功课；可自然提示“核心速查整理在图里方便存图”，正文重点展开原理、浓度与避坑步骤，不要机械逐字复述图上标题。'
          : '画面为手机「苹果备忘录」随手记录风，语气自然坦诚像给朋友划重点，和图文要点互补收口。'
        : defaultTemplate === 'provocation_poster'
          ? '画面为强冲击大字报，开头第一句直接抛反差观点，短句锋利不拖泥带水。'
          : defaultTemplate === 'red_black_ingredient' || defaultTemplate === 'three_col_formula'
            ? '画面为专业成分/公式卡，行文讲究结构化与客观依据，少讲空泛情绪词。'
            : '结合真实实拍图自然展开体感细节，避免过度夸张修辞。',
    slides: buildFallbackSlides({
      coverTemplateId: defaultTemplate,
      title: baseTitle,
      subtitle: baseSubtitle,
      isDeepGuide,
      aiContentMaterial,
      factPack,
      submissionImages: cleanSubImages,
      officialImages,
      planItem,
    }),
  };

  if (useLlm && canUseLlm(llmConfig) && contentFormat !== 'video_script') {
    try {
      const tplListText = CARD_TEMPLATES.map((t) => `- ${t.id}（${t.label}）：${t.description}`).join('\n');
      const prompt = [
        `【选题】${baseTitle}`,
        `【风格槽位】${planItem?.label || '默认'}（${planItem?.kind || 'self_style'}）`,
        `【账号默认偏好】${lockedTemplate ? `已锁定必须使用「${lockedTemplate}」` : '自动（由你决定最优视觉方案）'}`,
        `【内容深度】${isDeepGuide ? '深度科普/使用指南/多品对比（请优先考虑 apple_notes_rich 并保留正文深度 650~1200 字！）' : '日常实测/体验分享'}`,
        `【现有素材】博主实拍图 ${cleanSubImages.length} 张（索引 0..${Math.max(0, cleanSubImages.length - 1)}）｜SKU 官图 ${officialImages.length} 张`,
        aiContentMaterial?.summary ? `【AI 内容研究员摘要】${aiContentMaterial.summary}` : '',
        Array.isArray(aiContentMaterial?.sections) && aiContentMaterial.sections.length > 0
          ? `【研究模块】\n${aiContentMaterial.sections.map((s) => `- ${s.heading}：${(s.points || []).slice(0, 2).join('；')}`).join('\n')}`
          : '',
        `【可用渲染皮肤】\n${tplListText}\n- raw_only（纯实拍原图，不套模板卡片）`,
        '请输出《图文分工分镜》JSON（严禁修改事实），格式：{"coverTemplateId":"模板ID或raw_only","directorRationale":"30-70字说明为什么这样排","bodyDepthMode":"deep_guide或balanced或card_led_concise","targetBodyCharRange":[最小字数,最大字数],"writerStyleCue":"给AI笔记主笔的行文语气与图文分工提示(30-70字)","slides":[{"role":"cover或detail_card或raw_photo","source":"code_card或raw_photo","templateId":"模板ID或none","directorReason":"20字内","embeddedPhotoIndexes":[0],"photoIndex":0,"title":"<=22字","subtitle":"<=26字","lines":["最多6条短要点"],"listStyle":"bullets或steps","photoCaption":"<=18字"}]}',
      ]
        .filter(Boolean)
        .join('\n');

      const meta = await callChatCompletionWithMeta(llmConfig, {
        systemPrompt:
          '你是「AI 视觉导演」，负责在主笔动笔前先定下整篇小红书笔记的《图文分工分镜》。你决定用哪种视觉皮肤（如苹果备忘录图文混排/三栏公式/红黑成分/四宫格/大字报/纯原图）、排几张图、哪些干货上画面、正文应写多深什么口吻。若账号已锁定默认偏好，coverTemplateId 必须服从该偏好。只返回合法 JSON。',
        userPrompt: prompt,
        temperature: 0.35,
        timeoutMs: 65_000,
        primaryTimeoutMs: 35_000,
        fallbackTimeoutMs: 25_000,
        fastFallbackTimeoutMs: 18_000,
        reasoningEffort: 'low',
        responseFormatJson: true,
      });
      const parsed = meta?.content ? extractJsonObject(meta.content) : null;
      if (parsed && typeof parsed === 'object') {
        const chosenCover = lockedTemplate
          ? lockedTemplate
          : parsed.coverTemplateId === 'raw_only' || isValidCardTemplateId(parsed.coverTemplateId)
            ? parsed.coverTemplateId
            : defaultTemplate;

        const rawSlides = Array.isArray(parsed.slides) ? parsed.slides.slice(0, 6) : [];
        const safeSlides = rawSlides
          .map((s, idx) => {
            if (!s || typeof s !== 'object') return null;
            const isRaw =
              s.source === 'raw_photo' ||
              s.templateId === 'none' ||
              (idx === 0 && chosenCover === 'raw_only');
            if (isRaw) {
              if (cleanSubImages.length === 0) return null;
              const pIdx = Math.max(
                0,
                Math.min(cleanSubImages.length - 1, Number(s.photoIndex ?? idx) || 0)
              );
              return {
                slideId: `slide-${idx + 1}`,
                role: idx === 0 ? 'cover' : 'raw_photo',
                source: 'raw_photo',
                templateId: 'none',
                photoIndex: pIdx,
                directorReason: sliceChars(String(s.directorReason || '保留真实实拍原图').trim(), 0, 48),
                embeddedPhotoIndexes: [],
                title: '',
                subtitle: '',
                lines: [],
                listStyle: 'bullets',
                photoCaption: '',
              };
            }
            const tpl =
              idx === 0 && chosenCover !== 'raw_only'
                ? chosenCover
                : isValidCardTemplateId(s.templateId)
                  ? s.templateId
                  : isValidCardTemplateId(chosenCover)
                    ? chosenCover
                    : 'apple_notes_rich';
            const totalPhotos = cleanSubImages.length + officialImages.length;
            const emb = (Array.isArray(s.embeddedPhotoIndexes) ? s.embeddedPhotoIndexes : [])
              .map((n) => Number(n))
              .filter((n) => Number.isInteger(n) && n >= 0 && n < totalPhotos)
              .slice(0, 2);
            return {
              slideId: `slide-${idx + 1}`,
              role: idx === 0 ? 'cover' : 'detail_card',
              source: 'code_card',
              templateId: tpl,
              directorReason: sliceChars(String(s.directorReason || '图文提炼呈现').trim(), 0, 48),
              embeddedPhotoIndexes: emb,
              title: sliceChars(String(s.title || baseTitle).trim(), 0, 24),
              subtitle: sliceChars(String(s.subtitle || '').trim(), 0, 32),
              lines: (Array.isArray(s.lines) ? s.lines : [])
                .map((l) => String(l || '').trim())
                .filter(Boolean)
                .slice(0, 7),
              listStyle: s.listStyle === 'steps' ? 'steps' : 'bullets',
              photoCaption: sliceChars(String(s.photoCaption || '').trim(), 0, 28),
            };
          })
          .filter(Boolean);

        const rawRange = Array.isArray(parsed.targetBodyCharRange)
          ? parsed.targetBodyCharRange
          : baseBodyRange;
        const minC = Math.max(0, Number(rawRange[0]) || baseBodyRange[0]);
        const maxC = Math.max(minC, Number(rawRange[1]) || baseBodyRange[1]);
        const enforcedRange = isDeepGuide
          ? [Math.max(650, minC), Math.max(1000, Math.min(1400, maxC))]
          : [minC, maxC];

        storyboard = {
          ...storyboard,
          coverTemplateId: chosenCover,
          directorRationale: sliceChars(
            String(parsed.directorRationale || storyboard.directorRationale).trim(),
            0,
            120
          ),
          bodyDepthMode: isDeepGuide
            ? 'deep_guide'
            : ['deep_guide', 'balanced', 'card_led_concise'].includes(parsed.bodyDepthMode)
              ? parsed.bodyDepthMode
              : storyboard.bodyDepthMode,
          targetBodyCharRange: enforcedRange,
          writerStyleCue: sliceChars(
            String(parsed.writerStyleCue || storyboard.writerStyleCue).trim(),
            0,
            120
          ),
          slides: safeSlides.length > 0 ? safeSlides : storyboard.slides,
        };
      }
    } catch (err) {
      console.warn('[visualDirectorAgent] storyboard fallback:', err?.message || err);
    }
  }

  return storyboard;
}

export async function renderVisualStoryboard({
  storyboard,
  draft = {},
  factPack = null,
  submissionImages = [],
  postId = 'note',
  creatorHandle = '',
  db = null,
  org = null,
  adBrief = null,
  integrationConfig = {},
  allowAiImageFallback = false,
} = {}) {
  const cleanSubImages = (Array.isArray(submissionImages) ? submissionImages : []).filter(Boolean);
  const officialImages = (Array.isArray(factPack?.productImageUrls) ? factPack.productImageUrls : []).filter(
    Boolean
  );
  const allPhotos = [...cleanSubImages, ...officialImages];
  const slides = Array.isArray(storyboard?.slides) && storyboard.slides.length > 0
    ? storyboard.slides
    : buildFallbackSlides({
        coverTemplateId: storyboard?.coverTemplateId || 'apple_notes_rich',
        title: draft?.title || '重点整理',
        subtitle: factPack?.matchedSkuNames?.[0] || '',
        isDeepGuide: storyboard?.bodyDepthMode === 'deep_guide',
        aiContentMaterial: null,
        factPack,
        submissionImages: cleanSubImages,
        officialImages,
      });

  const bodyLinesFallback = String(draft?.body || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .slice(0, 6);

  const visualItems = [];
  for (let idx = 0; idx < slides.length; idx += 1) {
    const s = slides[idx];
    const slideId = s.slideId || `slide-${idx + 1}`;
    if (s.source === 'raw_photo') {
      const pIdx = Math.max(0, Math.min(cleanSubImages.length - 1, Number(s.photoIndex ?? 0) || 0));
      const rawUrl = cleanSubImages[pIdx];
      if (!rawUrl) continue;
      visualItems.push({
        slideId,
        url: rawUrl,
        source: 'raw_photo',
        isAiGenerated: false,
        templateId: 'none',
        role: idx === 0 ? 'cover' : 'raw_photo',
        directorReason: s.directorReason || '保留真实实拍原图',
        rawSourceUrl: rawUrl,
        revisionHistory: [],
      });
      continue;
    }

    const templateId = isValidCardTemplateId(s.templateId) ? s.templateId : 'apple_notes_rich';
    const embeddedUrls = (Array.isArray(s.embeddedPhotoIndexes) ? s.embeddedPhotoIndexes : [])
      .map((i) => allPhotos[i])
      .filter(Boolean)
      .slice(0, 2);

    const cardPayload = sanitizeCardPayload(
      {
        title: (idx === 0 ? draft?.title : s.title) || s.title || draft?.title || '重点整理',
        subtitle:
          s.subtitle ||
          (idx === 0
            ? draft?.coverHeadline?.replace(/[/／]/g, ' · ') || factPack?.matchedSkuNames?.[0] || ''
            : ''),
        lines:
          Array.isArray(s.lines) && s.lines.length > 0
            ? s.lines
            : bodyLinesFallback.length > 0
              ? bodyLinesFallback
              : [draft?.title || '重点整理'],
        listStyle: s.listStyle || 'bullets',
        photoCaption: s.photoCaption || '',
        quantChips: (factPack?.quantitativeParams || []).slice(0, 4),
        authorHandle: creatorHandle,
        imageUrls: embeddedUrls,
      },
      { db, org, adBrief }
    );
    cardPayload.imageUrls = embeddedUrls;

    const card = await renderHtmlCardToImage({
      templateId,
      payload: cardPayload,
      postId,
      slideIndex: idx + 1,
    });
    visualItems.push({
      slideId,
      url: card.url,
      source: 'code_card',
      isAiGenerated: false,
      templateId: card.templateId,
      renderer: card.renderer,
      role: idx === 0 ? 'cover' : 'detail_card',
      directorReason: s.directorReason || `AI 视觉导演选用「${getTemplateLabel(card.templateId)}」`,
      cardPayload,
      rawSourceUrl: cleanSubImages[0] || '',
      revisionHistory: [],
    });
  }

  // Fallback: handle legacy 2-photo vertical collage if requested explicitly
  if (visualItems.length === 0 && cleanSubImages.length >= 2) {
    const topPath = resolveLocalUploadPath(cleanSubImages[0]);
    const botPath = resolveLocalUploadPath(cleanSubImages[1]);
    if (topPath && botPath && fs.existsSync(topPath) && fs.existsSync(botPath)) {
      try {
        const col = await renderDualVerticalCollage({
          topPhotoPath: topPath,
          bottomPhotoPath: botPath,
          postId,
        });
        visualItems.push({
          slideId: 'slide-1',
          url: col.url,
          source: 'raw_collage',
          isAiGenerated: false,
          templateId: 'collage_2',
          role: 'cover',
          directorReason: '双实拍竖向拼图',
          rawSourceUrl: cleanSubImages[0],
          revisionHistory: [],
        });
      } catch {
        // fall through to raw photos
      }
    }
  }

  // Optional AI atmospheric fallback when zero real photos & enabled (non-ad only)
  if (
    allowAiImageFallback &&
    !adBrief &&
    cleanSubImages.length === 0 &&
    integrationConfig?.imageGenEnabled &&
    officialImages.length === 0
  ) {
    const aiImg = await generateAiImageAsset({
      prompt: `Clean minimalist editorial lifestyle illustration for Xiaohongshu note about ${String(
        draft?.title || 'daily routine'
      ).slice(0, 30)}, soft daylight, pastel tones, no brand logos`,
      postId,
      label: 'AI 生成氛围配图 · 请一眼核对无畸变',
      integrationConfig,
    });
    if (aiImg.ok) {
      visualItems.push({
        slideId: `slide-${visualItems.length + 1}`,
        url: aiImg.url,
        source: 'ai_generated',
        isAiGenerated: true,
        aiModel: aiImg.model,
        aiNote: 'AI 生成图 · 请审核员一眼核对无畸变',
        templateId: 'none',
        role: 'ai_atmosphere',
        directorReason: '当前无实拍图，自动补充氛围配图',
        revisionHistory: [],
      });
    }
  }

  return {
    imageUrls: visualItems.map((v) => v.url),
    visualItems,
    visualStoryboard: storyboard,
  };
}

export async function reviseSingleVisualSlide({
  post,
  slideIndex = 0,
  instruction = '',
  templateIdOverride = '',
  embedPhotoUrls = null,
  creator = null,
  org = null,
  db = null,
  llmConfig = null,
  actor = '运营',
} = {}) {
  if (!post) throw new Error('未找到目标笔记');
  const now = getBeijingNow().label;
  const cleanInst = String(instruction || '').trim();
  const cleanOverride = String(templateIdOverride || '').trim();

  const currentUrls = Array.isArray(post.imageUrls) ? [...post.imageUrls] : [];
  if (slideIndex < 0 || slideIndex >= Math.max(1, currentUrls.length)) {
    throw new Error('目标图片序号超出范围');
  }

  const visualItems =
    Array.isArray(post.visualItems) && post.visualItems.length > 0
      ? post.visualItems.map((it) => ({ ...it }))
      : currentUrls.map((url, idx) => ({
          slideId: `slide-${idx + 1}`,
          url,
          source: url.includes('/posters/') ? 'code_card' : 'raw_photo',
          isAiGenerated: false,
          templateId: url.includes('/posters/') ? 'ios_memo_grey' : 'none',
          role: idx === 0 ? 'cover' : 'detail_card',
          directorReason: '',
          rawSourceUrl: idx === 0 ? post.rawCoverImageUrl || url : url,
          revisionHistory: [],
        }));

  while (visualItems.length <= slideIndex) {
    const url = currentUrls[visualItems.length] || '';
    visualItems.push({
      slideId: `slide-${visualItems.length + 1}`,
      url,
      source: 'raw_photo',
      isAiGenerated: false,
      templateId: 'none',
      role: visualItems.length === 0 ? 'cover' : 'raw_photo',
      directorReason: '',
      rawSourceUrl: url,
      revisionHistory: [],
    });
  }

  const targetItem = visualItems[slideIndex];
  const prevUrl = targetItem.url || currentUrls[slideIndex] || '';
  const prevTemplateId = targetItem.templateId || 'none';
  const prevHistory = Array.isArray(targetItem.revisionHistory) ? targetItem.revisionHistory : [];

  // Gather available real photos for embedding or restoring raw photo
  const rawPhotoPool = [
    ...new Set(
      [
        targetItem.rawSourceUrl,
        post.rawCoverImageUrl,
        ...visualItems.filter((it) => it.source === 'raw_photo').map((it) => it.url),
        ...currentUrls.filter((u) => u && !u.includes('/uploads/posters/')),
        ...(Array.isArray(post.factPack?.productImageUrls) ? post.factPack.productImageUrls : []),
      ].filter(Boolean)
    ),
  ];

  const hintTpl = resolveTemplateFromHintText(cleanInst);
  const resolvedTpl =
    cleanOverride === 'raw_only' || (!cleanOverride && hintTpl === 'raw_only')
      ? 'raw_only'
      : isValidCardTemplateId(cleanOverride)
        ? cleanOverride
        : isValidCardTemplateId(hintTpl)
          ? hintTpl
          : isValidCardTemplateId(targetItem.templateId)
            ? targetItem.templateId
            : 'apple_notes_rich';

  let updatedSlide;
  let revisedBy = 'deterministic';

  if (resolvedTpl === 'raw_only') {
    const rawUrl = targetItem.rawSourceUrl || rawPhotoPool[0] || '';
    if (!rawUrl) {
      throw new Error('当前笔记没有可还原的原始实拍图');
    }
    updatedSlide = {
      ...targetItem,
      url: rawUrl,
      source: 'raw_photo',
      isAiGenerated: false,
      templateId: 'none',
      directorReason: cleanInst || '已还原为干净实拍原图',
      revisionHistory: [
        ...prevHistory,
        {
          id: makeId('visrev'),
          at: now,
          actor,
          instruction: cleanInst || '切换为纯实拍原图',
          prevTemplateId,
          nextTemplateId: 'none',
          revisedBy: 'deterministic',
        },
      ].slice(-20),
    };
  } else {
    const basePayload = targetItem.cardPayload || {
      title: post.title || '重点整理',
      subtitle: String(post.coverHeadline || '').replace(/[/／]/g, ' · '),
      lines: String(post.body || '')
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'))
        .slice(0, 6),
      listStyle: 'bullets',
      photoCaption: '',
      quantChips: (post.factPack?.quantitativeParams || []).slice(0, 4),
      authorHandle: creator?.xhsHandle || '',
      imageUrls: rawPhotoPool.slice(0, resolvedTpl === 'apple_notes_rich' ? 2 : 1),
    };

    let nextTpl = resolvedTpl;
    let nextReason = `已切换为「${getTemplateLabel(resolvedTpl)}」`;
    let nextPayload = { ...basePayload };
    if (Array.isArray(embedPhotoUrls)) {
      nextPayload.imageUrls = embedPhotoUrls.filter(Boolean).slice(0, 2);
    }

    const effectiveCfg = llmConfig || db?.llmConfig || null;
    if (cleanInst && canUseLlm(effectiveCfg)) {
      try {
        const prompt = [
          `【当前要微调的图片】第 ${slideIndex + 1} 张（${slideIndex === 0 ? '首图封面' : '内页图'}）`,
          `【运营微调指令】${cleanInst}`,
          cleanOverride ? `【强制指定模板】${cleanOverride}` : '',
          `【当前卡片数据】${JSON.stringify({ templateId: prevTemplateId, ...nextPayload, imageUrls: undefined })}`,
          `【可嵌入实拍/产品图数量】${rawPhotoPool.length} 张（索引 0..${Math.max(0, rawPhotoPool.length - 1)}）`,
          `【笔记标题】${post.title || ''}`,
          `【正文摘录】${sliceChars(post.body || '', 0, 500)}`,
          post.aiContentMaterial?.summary ? `【研究结论】${post.aiContentMaterial.summary}` : '',
          `【可选模板】${CARD_TEMPLATES.map((t) => `${t.id}(${t.label})`).join('、')}`,
          '只输出合法 JSON：{"templateId":"模板ID","directorReason":"一句话说明调整思路","title":"<=24字","subtitle":"<=30字","lines":["最多6条精华要点"],"listStyle":"bullets或steps","photoCaption":"<=18字","embeddedPhotoIndexes":[0]}',
        ]
          .filter(Boolean)
          .join('\n');

        const meta = await callChatCompletionWithMeta(effectiveCfg, {
          systemPrompt:
            '你是「AI 视觉导演」，当前只负责按运营指令重调【这一张图】，绝不改动笔记正文。若指令指定了模板或说“苹果备忘录”，必须切换为对应模板（如 apple_notes_rich）。只输出合法 JSON。',
          userPrompt: prompt,
          temperature: 0.35,
          timeoutMs: 75_000,
          primaryTimeoutMs: 45_000,
          fallbackTimeoutMs: 25_000,
          fastFallbackTimeoutMs: 20_000,
          reasoningEffort: 'low',
          responseFormatJson: true,
        });
        const parsed = meta?.content ? extractJsonObject(meta.content) : null;
        if (parsed && typeof parsed === 'object') {
          revisedBy = 'llm';
          nextTpl = isValidCardTemplateId(cleanOverride)
            ? cleanOverride
            : isValidCardTemplateId(parsed.templateId)
              ? parsed.templateId
              : resolvedTpl;
          nextReason = sliceChars(String(parsed.directorReason || nextReason).trim(), 0, 80);
          const embUrls = Array.isArray(embedPhotoUrls)
            ? embedPhotoUrls.filter(Boolean).slice(0, 2)
            : Array.isArray(parsed.embeddedPhotoIndexes)
              ? parsed.embeddedPhotoIndexes
                  .map((i) => rawPhotoPool[Number(i)])
                  .filter(Boolean)
                  .slice(0, 2)
              : nextPayload.imageUrls;
          nextPayload = {
            ...nextPayload,
            title: parsed.title || nextPayload.title,
            subtitle: parsed.subtitle ?? nextPayload.subtitle,
            lines:
              Array.isArray(parsed.lines) && parsed.lines.length > 0
                ? parsed.lines
                : nextPayload.lines,
            listStyle: parsed.listStyle === 'steps' ? 'steps' : 'bullets',
            photoCaption: parsed.photoCaption ?? nextPayload.photoCaption,
            imageUrls: embUrls,
          };
        }
      } catch (err) {
        console.warn('[visualDirectorAgent] reviseSingleVisualSlide LLM fallback:', err?.message || err);
      }
    }

    const sanitized = sanitizeCardPayload(nextPayload, {
      db,
      org,
      adBrief: post.adBriefSnapshot || null,
    });
    sanitized.imageUrls = (Array.isArray(nextPayload.imageUrls) ? nextPayload.imageUrls : []).filter(
      Boolean
    );

    const rendered = await renderHtmlCardToImage({
      templateId: nextTpl,
      payload: sanitized,
      postId: post.id,
      slideIndex: slideIndex + 1,
    });

    updatedSlide = {
      ...targetItem,
      url: rendered.url,
      source: 'code_card',
      isAiGenerated: false,
      templateId: rendered.templateId,
      renderer: rendered.renderer,
      directorReason: nextReason,
      cardPayload: sanitized,
      rawSourceUrl: targetItem.rawSourceUrl || rawPhotoPool[0] || '',
      revisionHistory: [
        ...prevHistory,
        {
          id: makeId('visrev'),
          at: now,
          actor,
          instruction: cleanInst || `切换模板为「${getTemplateLabel(rendered.templateId)}」`,
          prevTemplateId,
          nextTemplateId: rendered.templateId,
          revisedBy,
        },
      ].slice(-20),
    };
  }

  visualItems[slideIndex] = updatedSlide;
  currentUrls[slideIndex] = updatedSlide.url;
  post.visualItems = visualItems;
  post.imageUrls = currentUrls.slice(0, 6);
  if (slideIndex === 0) {
    post.coverUrl = updatedSlide.url;
    if (!post.rawCoverImageUrl && prevUrl && !prevUrl.includes('/uploads/posters/')) {
      post.rawCoverImageUrl = prevUrl;
    }
  }
  post.updatedAt = now;

  // Record in unified post.aiRevisionHistory
  post.aiRevisionHistory = Array.isArray(post.aiRevisionHistory) ? post.aiRevisionHistory : [];
  post.aiRevisionHistory.push({
    id: makeId('rev'),
    at: now,
    actor,
    agentName: 'AI 视觉导演',
    targetSection: `visual_slide_${slideIndex + 1}`,
    instruction:
      cleanInst || `将图 ${slideIndex + 1} 切换为「${getTemplateLabel(updatedSlide.templateId)}」`,
    rewrittenBy: revisedBy,
    prevTitle: prevTemplateId,
    nextTitle: updatedSlide.templateId,
    prevBodyLen: 0,
    nextBodyLen: 0,
  });
  post.aiRevisionHistory = post.aiRevisionHistory.slice(-50);

  recordEvolutionSample(
    {
      stage: 'visual_slide_revise',
      editType: 'ai_revision',
      orgId: org?.id || creator?.orgId || '',
      creatorId: post.creatorId || creator?.id || '',
      creatorName: creator?.name || '',
      entityId: `${post.id}#slide${slideIndex + 1}`,
      actor,
      inputContext: { postTitle: post.title || '', slideIndex },
      aiOriginal: {
        templateId: targetItem.templateId || 'none',
        cardPayload: targetItem.cardPayload || null,
      },
      before: {
        templateId: targetItem.templateId || 'none',
        cardPayload: targetItem.cardPayload || null,
      },
      userInstruction: cleanInst || `切换模板为 ${updatedSlide.templateId}`,
      after: {
        templateId: updatedSlide.templateId,
        cardPayload: updatedSlide.cardPayload || null,
      },
    },
    { db }
  );

  // Sync winning candidate preview if linked
  if (Array.isArray(post.styleCandidates) && post.selectedCandidateId) {
    const sel = post.styleCandidates.find(
      (c) => c.id === post.selectedCandidateId || c.styleId === post.selectedCandidateId
    );
    if (sel) {
      sel.imageUrls = [...post.imageUrls];
      sel.visualItems = [...post.visualItems];
    }
  }

  return { post, slide: updatedSlide, slideIndex, revisedBy };
}
