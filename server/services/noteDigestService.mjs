import { sliceChars } from '../utils/ids.mjs';

const JUNK_COMMENT_RE =
  /^(?:蹲|蹲一个|蹲蹲|蹲后续|蹲链接|互|互粉|互赞|互关|接|接好运|dd|滴滴|码住|马住|mark|已三连|已赞|已收藏|哈哈哈+|笑死|冲|冲鸭|赞|棒|绝了|收藏了|学到了|谢谢|感谢|厉害|好看|好美|好漂亮|求链接|链接|同款|怎么买|多少钱|在哪买|打卡|来了|沙发|路过|加油|确实|是的|没错|对的|同意|真的吗?|太牛了|太棒了|爱了|喜欢|想要|期待|更新)+$/i;

const QUESTION_RE =
  /[？?]|(?:请问|怎么|咋|如何|适合|能不能|可以吗|可不可以|行不行|会闷|会搓泥|会泛红|会刺痛|会爆痘|会反黑|选哪个|哪个好|区别|求推荐|求问|先用哪个|多久|频率|平替|替代|真假怎么|选正装还是|对比|更推荐|哪个合适|智妍|修丽可|菁纯)/;

const OBJECTION_RE =
  /(?:但是|不过|踩雷|鸡肋|搓泥|闷痘|长痘|闭口|爆痘|泛红|过敏|刺痛|辣眼|拔干|卡粉|油腻|厚重|粘腻|黏腻|假滑|智商税|一般|劝退|不好用|别买|别入|反黑|刺激|脱皮|起皮|没效果|没什么用|无功无过|交学费|太贵|不值|有酒精|有香精|味道重|难闻|氧化|暗沉|垮|不吸收|翻车)/;

const PRAISE_ONLY_RE =
  /^(?:真的?很好?用|太好用|超级好用|无限回购|空瓶了好几|已经用了好多|我最喜欢这款|真心好用|爱了爱了|闭眼冲|真香|绝了|yyds).{0,18}$/i;

const IMAGE_DEPENDENT_RE = /(?:上图|看图|如图|图片里|图上|都在图里|见图|下图|图一|图二|放图)/;

export function deduplicateBodyText(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  // Remove inline hashtag blocks (including malformed comma/sentence spam hashtags)
  const stripped = raw.replace(/#[^#\n]{1,60}?\[话题\]#?/g, '').trim();
  const paras = stripped
    .split(/\r?\n+/)
    .map((p) => p.replace(/^#[^#\s]{1,80}$/, '').trim())
    .filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const p of paras) {
    // Strip leading malformed hashtag glued to paragraph start
    const cleanP = p.replace(/^#[^\s#]*?(?:第一次给大家|分享|避雷)[^，,。]{0,40}[，,]?/g, '').trim() || p;
    const key = cleanP.replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase();
    if (!key) continue;
    // Skip exact/near-exact duplicate paragraphs (fixes double-pasted XHS bodies)
    if (seen.has(key)) continue;
    if (key.length >= 16 && [...seen].some((prev) => prev.length >= 16 && (prev.includes(key) || key.includes(prev)))) {
      continue;
    }
    seen.add(key);
    out.push(cleanP);
  }
  return out.join('\n').trim();
}

export function isImageDependentWeakText(note) {
  const cleanBody = deduplicateBodyText(note?.fullDesc || '');
  const transcript = String(
    note?.videoTranscript || note?.transcript || note?.asrText || note?.subtitleText || ''
  ).trim();
  if (transcript.length >= 60) return false;
  const effectiveLen = [...cleanBody].length;
  if (effectiveLen >= 220) return false;
  const cmtText = Array.isArray(note?.topComments)
    ? note.topComments.map((c) => (typeof c === 'string' ? c : c?.content || c?.text || '')).join(' ')
    : '';
  return IMAGE_DEPENDENT_RE.test(cleanBody) || IMAGE_DEPENDENT_RE.test(cmtText);
}

export function hasRichNoteContent(note) {
  if (!note || typeof note !== 'object') return false;
  if (note.isManual) return true;
  const transcript = String(
    note.videoTranscript || note.transcript || note.asrText || note.subtitleText || ''
  ).trim();
  if (transcript.length >= 20) return true;
  const cleanDesc = deduplicateBodyText(note.fullDesc || '');
  if ([...cleanDesc].length >= 20) return true;
  const commentsLen = Array.isArray(note.topComments) ? note.topComments.length : 0;
  if (note.detailSynced && (String(note.fullDesc || '').trim().length > 0 || commentsLen > 0)) return true;
  return false;
}

export function getContentCompleteness(note) {
  return hasRichNoteContent(note) ? 'full' : 'title_only';
}

export function extractTagsFromText(text, existingTags = []) {
  const out = [];
  const seen = new Set();
  const pushTag = (raw) => {
    const clean = String(raw?.name || raw || '')
      .replace(/^#+/, '')
      .replace(/\[话题\]$/i, '')
      .replace(/#/g, '')
      .trim();
    if (!clean || [...clean].length > 14) return;
    if (/[，,。！!？?：:；;、\s]/.test(clean)) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  if (Array.isArray(existingTags)) {
    for (const t of existingTags) pushTag(t);
  }
  const src = String(text || '');
  if (src) {
    const re = /#([^#\s\[\]]{1,24})(?:\[话题\])?/g;
    let match;
    while ((match = re.exec(src)) !== null) {
      pushTag(match[1]);
      if (out.length >= 12) break;
    }
  }
  return out.slice(0, 10);
}

export function computeEngagementSignal({ likes = 0, collected = 0, comments = 0 } = {}) {
  const safeLikes = Math.max(0, Number(likes) || 0);
  const safeCollected = Math.max(0, Number(collected) || 0);
  const safeComments = Math.max(0, Number(comments) || 0);
  const collectToLikeRatio =
    safeLikes > 0 ? Math.round((safeCollected / safeLikes) * 100) / 100 : 0;
  const commentToLikeRatio =
    safeLikes > 0 ? Math.round((safeComments / safeLikes) * 100) / 100 : 0;

  let signalLabel = '常规互动样本';
  if (safeLikes >= 20 && collectToLikeRatio >= 0.45) {
    signalLabel = '高收藏干货型（藏赞比高，适合清单/步骤/对比/成分拆解）';
  } else if (safeLikes >= 20 && commentToLikeRatio >= 0.12) {
    signalLabel = '高讨论争议/答疑型（评赞比高，适合观点交锋/评论痛点续写）';
  } else if (safeLikes >= 500) {
    signalLabel = '高点赞强共鸣爆款（情绪/反差钩子强）';
  }

  return {
    likes: safeLikes,
    collected: safeCollected,
    comments: safeComments,
    collectToLikeRatio,
    commentToLikeRatio,
    signalLabel,
  };
}

function cleanCommentText(raw) {
  return String(raw || '')
    .replace(/\[[^\]]{1,8}\]/g, '') // strip [doge], [偷笑R], etc.
    .replace(/\s+/g, ' ')
    .trim();
}

function stripPunctAndEmoji(str) {
  return String(str || '')
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Component}\p{P}\p{S}\s]/gu, '')
    .trim();
}

const RESONANCE_RE =
  /(?:用了好几|空瓶|回购|已经用|同感|说得太对|说到心坎|太真实|大实话|救命|真香|好用|温和|舒服|稳|改善|不闷|不搓泥|不油|适合|确实|真的|推荐|宝藏|省流|终于有人)/;

function truncateAtClause(str, maxChars = 76) {
  const clean = String(str || '').trim();
  const chars = [...clean];
  if (chars.length <= maxChars) return clean;
  const slice = chars.slice(0, maxChars).join('');
  const lastBreak = Math.max(
    slice.lastIndexOf('。'),
    slice.lastIndexOf('！'),
    slice.lastIndexOf('？'),
    slice.lastIndexOf('!'),
    slice.lastIndexOf('?'),
    slice.lastIndexOf('；'),
    slice.lastIndexOf(';'),
    slice.lastIndexOf('，'),
    slice.lastIndexOf(',')
  );
  if (lastBreak >= Math.floor(maxChars * 0.45)) {
    return slice.slice(0, lastBreak).replace(/[，,、；;]+$/, '').trim();
  }
  return slice.trim();
}

export function extractCommentSignals(topComments = []) {
  const rawList = Array.isArray(topComments) ? topComments : [];
  const valid = [];
  const seen = new Set();

  for (const c of rawList) {
    const rawText = typeof c === 'string' ? c : c?.content || c?.text || '';
    const cleaned = cleanCommentText(rawText);
    if (!cleaned) continue;
    const stripped = stripPunctAndEmoji(cleaned);
    if ([...stripped].length < 4) continue;
    if (JUNK_COMMENT_RE.test(stripped)) continue;
    if (/^只回答粉丝|集中回|私信/.test(cleaned)) continue;
    const dedupKey = stripped.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    valid.push({
      content: truncateAtClause(cleaned, 90),
      likes: Math.max(0, Number(typeof c === 'object' ? c?.likes ?? c?.like_count ?? 0 : 0) || 0),
      authorNickname: String(typeof c === 'object' ? c?.authorNickname || '' : '').trim(),
    });
  }

  // Prioritize questions / objections / allergy / comparisons over pure praise
  const rankPain = (item) => {
    let score = item.likes;
    if (/过敏|泛红|翻车|闷痘|搓泥|刺痛/.test(item.content)) score += 20;
    if (/智妍|修丽可|菁纯|兰蔻|对比|选哪个|区别|推荐哪个/.test(item.content)) score += 15;
    if (PRAISE_ONLY_RE.test(item.content)) score -= 50;
    return score;
  };
  valid.sort((a, b) => rankPain(b) - rankPain(a));

  const questions = [];
  const objections = [];
  const resonances = [];
  const usedInBucket = new Set();

  for (const item of valid) {
    const key = item.content.toLowerCase();
    if (/[？?]/.test(item.content) && questions.length < 3) {
      questions.push(item);
      usedInBucket.add(key);
    } else if (OBJECTION_RE.test(item.content) && objections.length < 3) {
      objections.push(item);
      usedInBucket.add(key);
    } else if (QUESTION_RE.test(item.content) && questions.length < 3) {
      questions.push(item);
      usedInBucket.add(key);
    } else if (!PRAISE_ONLY_RE.test(item.content) && RESONANCE_RE.test(item.content) && resonances.length < 3) {
      resonances.push(item);
      usedInBucket.add(key);
    }
  }

  // Fill remaining resonances only with non-trivial informative comments
  for (const item of valid) {
    if (resonances.length >= 3) break;
    const key = item.content.toLowerCase();
    if (usedInBucket.has(key)) continue;
    if ([...stripPunctAndEmoji(item.content)].length >= 8 && !PRAISE_ONLY_RE.test(item.content)) {
      resonances.push(item);
      usedInBucket.add(key);
    }
  }

  const orderedQuotes = [];
  const quoteSeen = new Set();
  for (const item of [...objections, ...questions, ...resonances]) {
    const q = truncateAtClause(item.content, 76);
    if (!q || quoteSeen.has(q)) continue;
    quoteSeen.add(q);
    orderedQuotes.push(q);
    if (orderedQuotes.length >= 5) break;
  }

  return {
    validCount: valid.length,
    questions,
    objections,
    resonances,
    topValidQuotes: orderedQuotes,
  };
}

function buildCompactBodyDigest(text, maxChars = 260) {
  const clean = String(text || '')
    .replace(/#([^#\s\[\]]{1,24})(?:\[话题\])?/g, '')
    .replace(/\r?\n+/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  const totalLen = [...clean].length;
  if (totalLen <= maxChars) return clean;

  const head = sliceChars(clean, 0, 95);
  const tail = sliceChars(clean, Math.max(0, totalLen - 55), totalLen);
  const midSource = sliceChars(clean, 95, Math.max(95, totalLen - 55));

  // Extract sentences with numbers, products, tips, or strong opinions from the middle
  const sentences = midSource
    .split(/[。；;！!\/]+/)
    .map((s) => s.trim())
    .filter((s) => [...s].length >= 6);
  const scored = sentences
    .map((s, idx) => {
      let score = 0;
      if (/\d+(?:\.\d+)?[%％gG毫升mlML天周步款瓶]|成分|酸|醇|肽|玻色因|烟酰胺|油皮|干皮|敏肌|痘肌/.test(s)) score += 3;
      if (/但是|不过|缺点|优点|适合|不适合|别|不要|建议|避坑|搓泥|闷痘|泛红|清爽|厚重|质地|结论/.test(s)) score += 2;
      return { s, idx, score };
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx);

  const midBudget = Math.max(60, maxChars - 160);
  const picked = [];
  let used = 0;
  for (const item of scored) {
    const l = [...item.s].length;
    if (used + l + 1 > midBudget && picked.length > 0) continue;
    picked.push(item);
    used += l + 1;
    if (used >= midBudget) break;
  }
  picked.sort((a, b) => a.idx - b.idx);
  const mid = picked.map((p) => p.s).join('；');
  return sliceChars([head, mid, tail].filter(Boolean).join(' … '), 0, maxChars);
}

export function buildNoteIdeationPacket(note = {}, { mode = 'single' } = {}) {
  const completeness = getContentCompleteness(note);
  const title = String(note?.title || '').trim();
  const fullDesc = deduplicateBodyText(note?.fullDesc || '');
  const descSnippet = deduplicateBodyText(note?.descSnippet || '');
  const rawBody = fullDesc || descSnippet;
  const imageDependent = isImageDependentWeakText(note);
  const videoTranscript = String(
    note?.videoTranscript || note?.transcript || note?.asrText || note?.subtitleText || ''
  ).trim();
  const tags = extractTagsFromText(`${note?.fullDesc || ''}\n${videoTranscript}`, note?.tags);
  const likes = Number(note?.likes ?? note?.metrics?.likes ?? 0);
  const collected = Number(note?.collected ?? note?.metrics?.collected ?? 0);
  const comments = Number(note?.comments ?? note?.metrics?.comments ?? 0);
  const engagementSignal = computeEngagementSignal({ likes, collected, comments });
  const commentSignals = extractCommentSignals(note?.topComments);
  const noteTypeLabel = note?.type === 'video' || note?.noteType === 'video' ? '视频笔记' : '图文笔记';
  const author = String(note?.authorNickname || note?.sourceQuery || '小红书博主').trim();

  if (mode === 'batch') {
    const bodySource = fullDesc || videoTranscript || descSnippet;
    const digest = bodySource
      ? buildCompactBodyDigest(bodySource, completeness === 'full' ? 320 : 260)
      : '';
    const painComments = [
      ...commentSignals.questions.slice(0, 1).map((c) => `问:${sliceChars(c.content, 0, 38)}`),
      ...commentSignals.objections.slice(0, 1).map((c) => `疑:${sliceChars(c.content, 0, 38)}`),
    ];
    if (painComments.length < 2 && commentSignals.resonances.length > 0) {
      painComments.push(`评:${sliceChars(commentSignals.resonances[0].content, 0, 38)}`);
    }
    const header = `[作者:${author}/${noteTypeLabel}${note?.noteId || note?.xhsNoteId ? `/ID:${note.noteId || note.xhsNoteId}` : ''}] 《${title}》（赞${likes}/藏${collected}/评${comments}，藏赞比${engagementSignal.collectToLikeRatio}·${completeness === 'full' ? '含正文' : '仅标题'}）`;
    const parts = [header];
    if (digest) parts.push(`  核心内容：${digest}`);
    if (tags.length > 0) parts.push(`  标签：${tags.slice(0, 6).map((t) => `#${t}`).join(' ')}`);
    if (painComments.length > 0) parts.push(`  真实评论：${painComments.join('｜')}`);
    return {
      completeness,
      engagementSignal,
      tags,
      commentSignals,
      bodyDigest: digest,
      promptText: parts.join('\n'),
    };
  }

  // Single deep ideation packet
  const bodyBlock = rawBody
    ? sliceChars(rawBody, 0, 1200)
    : '';
  const transcriptBlock = videoTranscript ? sliceChars(videoTranscript, 0, 800) : '';
  const lines = [
    `[内容完整度: ${completeness === 'full' ? (imageDependent ? '正文字短且依赖图片信息（系统未读图）' : '完整正文') : '仅封面标题，严禁脑补未给出的正文细节'}]`,
    ...(imageDependent
      ? [
          '[内容提示: 原篇正文偏短且依赖图片信息（系统未读图），严禁脑补图片中的具体产品清单，也严禁擅自扩写不确定的化学表活或伪专业参数！]',
        ]
      : []),
    `体裁：${noteTypeLabel}｜作者：${author}`,
    `原题：${title || '（无标题）'}`,
    `互动数据：赞 ${likes} / 藏 ${collected} / 评 ${comments}｜藏赞比 ${engagementSignal.collectToLikeRatio} / 评赞比 ${engagementSignal.commentToLikeRatio}（${engagementSignal.signalLabel}）`,
  ];
  if (tags.length > 0) {
    lines.push(`话题标签：${tags.map((t) => `#${t}`).join(' ')}`);
  }
  if (bodyBlock) {
    lines.push(`原篇正文：\n${bodyBlock}`);
  } else {
    lines.push('原篇正文：（暂无正文，只能基于标题与已有信息克制提炼，严禁虚构产品成分或具体步骤）');
  }
  if (transcriptBlock) {
    lines.push(`视频口播文案：\n${transcriptBlock}`);
  }
  if (commentSignals.validCount > 0) {
    if (commentSignals.questions.length > 0) {
      lines.push(
        `评论区真实提问：\n${commentSignals.questions.map((c) => `- (${c.likes}赞) ${c.content}`).join('\n')}`
      );
    }
    if (commentSignals.objections.length > 0) {
      lines.push(
        `评论区质疑/痛点：\n${commentSignals.objections.map((c) => `- (${c.likes}赞) ${c.content}`).join('\n')}`
      );
    }
    if (commentSignals.resonances.length > 0) {
      lines.push(
        `评论区高赞共鸣：\n${commentSignals.resonances.map((c) => `- (${c.likes}赞) ${c.content}`).join('\n')}`
      );
    }
  } else {
    lines.push('评论区有效信号：暂无高信息量评论');
  }

  return {
    completeness,
    imageDependent,
    engagementSignal,
    tags,
    commentSignals,
    bodyDigest: buildCompactBodyDigest(rawBody || transcriptBlock, 260),
    promptText: lines.join('\n'),
  };
}
