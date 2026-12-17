import { callChatCompletion, extractJsonObject } from './llmService.mjs';
import { getBeijingNow } from '../utils/time.mjs';

const ACCOUNT_DECISION_LABELS = {
  upgrade_existing: '保留老号，升级人设与选题聚焦度',
  pivot_existing: '保留老号，清理简介并平稳转向新定位',
  recommend_new: '老号历史标签偏杂，建议同步筹备垂直新号',
};

function isJustOneSuccess(payload) {
  if (!payload || typeof payload !== 'object') return false;
  return payload.code === 0 || payload.code === '0' || payload.code === 200;
}

async function callJustOneGet(baseUrl, token, apiPath, params = {}, timeoutMs = 20_000) {
  const cleanBase = String(baseUrl || 'https://api.justoneapi.com').replace(/\/+$/, '');
  const usp = new URLSearchParams();
  usp.set('token', token);
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      usp.set(k, String(v).trim());
    }
  }
  const url = `${cleanBase}${apiPath}?${usp.toString()}`;
  const resp = await fetch(url, {
    method: 'GET',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Accept: 'application/json' },
  });
  const text = await resp.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`JustOneAPI 返回非 JSON 响应 (${resp.status})`);
  }
  if (!isJustOneSuccess(json)) {
    const code = json?.code ?? resp.status;
    const msg = json?.message || json?.msg || '未知业务错误';
    const err = new Error(`JustOneAPI (${code}): ${msg}`);
    err.apiCode = code;
    throw err;
  }
  return json.data;
}

function cleanUserInput(raw) {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/小红书号\s*[:：]?\s*/gi, '')
    .trim();
}

function extractFirstUrl(text, pattern) {
  const m = String(text || '').match(pattern);
  return m ? m[0].replace(/[，,。)）】\]>]+$/, '') : '';
}

function extractProfileIdFromText(text) {
  const m = String(text || '').match(/\/user\/profile\/([0-9a-fA-F]{24,29})/);
  if (m) return m[1];
  const bare = String(text || '').trim();
  if (/^[0-9a-fA-F]{24}$/.test(bare)) return bare;
  return '';
}

function extractNoteIdFromText(text) {
  const m = String(text || '').match(/\/(?:discovery\/item|explore)\/([0-9a-fA-F]{24})/);
  return m ? m[1] : '';
}

function normalizeNumber(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const s = String(val || '').trim();
  if (!s) return 0;
  const wan = s.match(/([\d.]+)\s*[万wW]/);
  if (wan) return Math.round(Number(wan[1]) * 10000);
  const num = Number(s.replace(/[^\d.]/g, ''));
  return Number.isFinite(num) ? Math.round(num) : 0;
}

function normalizeNoteItem(n) {
  if (!n || typeof n !== 'object') return null;
  const noteId = String(n.id || n.note_id || n.noteId || n.cursor || '').trim();
  const title = String(
    n.title || n.display_title || n.name || String(n.desc || '').slice(0, 32) || ''
  )
    .replace(/\s+/g, ' ')
    .trim();
  const likes = normalizeNumber(
    n.likes ?? n.liked_count ?? n.interact_info?.liked_count ?? n.like_count ?? 0
  );
  const collected = normalizeNumber(
    n.collected_count ?? n.interact_info?.collected_count ?? n.collect_count ?? 0
  );
  const comments = normalizeNumber(
    n.comments_count ?? n.comment_count ?? n.interact_info?.comment_count ?? 0
  );
  const coverUrl = String(
    n.images_list?.[0]?.url ||
      n.images_list?.[0]?.url_size_large ||
      n.cover?.url_default ||
      n.cover?.url ||
      n.image_list?.[0]?.url ||
      ''
  ).trim();
  const type =
    n.type === 'video' || n.is_video || Boolean(n.video_info_v2) ? 'video' : 'normal';
  return {
    noteId,
    title: title || '（无标题日常笔记）',
    type,
    likes,
    collected,
    comments,
    coverUrl,
    descSnippet: String(n.desc || '').replace(/\s+/g, ' ').trim().slice(0, 140),
  };
}

function buildDeterministicDiagnosis({ profileSnapshot, recentNotesSample, onboardingProfile }) {
  const notes = Array.isArray(recentNotesSample) ? recentNotesSample : [];
  const count = notes.length;
  const totalLikes = notes.reduce((s, n) => s + Number(n.likes || 0), 0);
  const totalCollected = notes.reduce((s, n) => s + Number(n.collected || 0), 0);
  const totalComments = notes.reduce((s, n) => s + Number(n.comments || 0), 0);
  const avgLikes = count > 0 ? Math.round(totalLikes / count) : 0;
  const avgCollected = count > 0 ? Math.round(totalCollected / count) : 0;
  const avgComments = count > 0 ? Math.round(totalComments / count) : 0;
  const imageCount = notes.filter((n) => n.type !== 'video').length;
  const imageNoteRatio = count > 0 ? Math.round((imageCount / count) * 100) : 100;

  const bio = String(profileSnapshot?.bio || '').trim();
  const nickname = String(profileSnapshot?.nickname || '').trim();
  const job = String(onboardingProfile?.occupationDetail || '').trim();

  const weaknesses = [];
  const improvementSuggestions = [];

  if (!bio || bio.length < 16) {
    weaknesses.push('主页简介过于简略或留白，新访客 3 秒内看不清你是做什么的、关注你能得到什么');
    improvementSuggestions.push(
      `用 4 行高转化简介写清「${job || '本职专业身份'} + 日常分享主题 + 真实人设亮点 + 互动钩子」`
    );
  }
  if (count === 0) {
    weaknesses.push('主页暂未抓取到公开历史笔记，属于近似空白的沉睡老号，尚未建立领域标签');
    improvementSuggestions.push('无需从零换号，直接按定制四件套改好昵称与简介，连续发 7 篇垂直笔记即可快速打标');
  } else {
    const shortTitleCount = notes.filter((n) => [...String(n.title || '')].length < 8).length;
    if (shortTitleCount >= Math.ceil(count * 0.45)) {
      weaknesses.push('过往不少笔记标题偏随性或像朋友圈日记，缺少搜索关键词与痛点钩子，自然流难以点开');
      improvementSuggestions.push('每篇笔记严格控制在 20 字内「人群/痛点 + 反差结果」标题，直接贴合小红书搜索流量');
    }
    if (avgLikes < 30 && avgCollected < 15) {
      weaknesses.push(`近期 ${count} 篇笔记均值赞藏偏低（均赞 ${avgLikes} / 均藏 ${avgCollected}），内容偏记录日常、缺少可收藏的干货或避坑结论`);
      improvementSuggestions.push('把「纯随手记」升级为「原相机实拍 + 1 句大实话避坑/选型结论」，显著拉高收藏率与长尾推荐');
    } else if (avgCollected < avgLikes * 0.35) {
      weaknesses.push('点赞高于收藏较多，说明画面或情绪有共鸣，但信息密度和实用清单感还不够强');
      improvementSuggestions.push('在图 2–图 4 加入极简大字结论卡和适用/劝退人群总结，把路过点赞转化为高意向收藏与私信');
    }
    if (imageNoteRatio < 45) {
      weaknesses.push('历史内容以视频为主，制作成本偏高，容易断更且不易批量保持稳定日更节奏');
      improvementSuggestions.push('切入「每日 3 分钟图文 4 图流」，用原相机实拍 + AI 整理文字即可稳定日更，跑出流量后再叠加爆款视频');
    }
  }

  if (weaknesses.length < 2) {
    weaknesses.push('内容方向和职业专业度尚未完全绑定，容易流于泛生活分享，难以形成高意向咨询与商业变现');
  }
  if (improvementSuggestions.length < 3) {
    improvementSuggestions.push(
      `紧扣「${job || onboardingProfile?.occupationCategory || '核心专长'}」建立 3 大固定栏目，坚持 14 天集中投喂让系统锁定精准人群`
    );
  }
  if (improvementSuggestions.length < 3) {
    improvementSuggestions.push('保留真人实拍的原生信任感，去掉广告套话，每篇只讲透 1 个小切口并引导评论区提问');
  }

  const followersNum = normalizeNumber(profileSnapshot?.followersText || profileSnapshot?.followers);
  let accountDecision = 'upgrade_existing';
  if (count >= 8 && avgLikes < 8 && followersNum < 200) {
    accountDecision = 'pivot_existing';
  }

  const pastStyleSummary =
    count > 0
      ? `账号「${nickname || '当前老号'}」已抓取近期 ${count} 篇公开笔记（图文占比 ${imageNoteRatio}%，均赞 ${avgLikes}、均藏 ${avgCollected}）。整体偏${
          avgLikes >= 50 ? '有一定互动基础的日常/经验分享' : '随性生活记录或早期零散尝试'
        }，${bio ? `当前简介为「${bio.slice(0, 48)}」` : '当前简介尚未明确垂直定位'}。`
      : `账号「${nickname || '当前老号'}」目前公开笔记很少或处于早期未起量状态，历史杂标签包袱轻，非常适合直接按新定位冷启动升级。`;

  return {
    metrics: {
      sampledNotesCount: count,
      avgLikes,
      avgCollected,
      avgComments,
      imageNoteRatio,
    },
    pastStyleSummary,
    weaknesses: weaknesses.slice(0, 4),
    improvementSuggestions: improvementSuggestions.slice(0, 3),
    accountDecision,
    accountDecisionLabel: ACCOUNT_DECISION_LABELS[accountDecision],
  };
}

export async function diagnoseManualXhsInput({
  rawInput = '',
  manualBio = '',
  manualNotesText = '',
  creator,
  llmConfig,
}) {
  const fetchedAt = getBeijingNow().label;
  const noteLines = String(manualNotesText || '')
    .split(/\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
  const recentNotesSample = noteLines.map((line, idx) => ({
    noteId: `manual-${idx + 1}`,
    title: line.slice(0, 40),
    type: 'normal',
    likes: 0,
    collected: 0,
    comments: 0,
    coverUrl: '',
    descSnippet: line.slice(0, 120),
  }));
  const profileSnapshot = {
    nickname: creator?.xhsHandle?.replace(/^@/, '') || creator?.name || '老号博主',
    redId: cleanUserInput(rawInput || creator?.xhsAccountId || ''),
    bio: String(manualBio || '').trim(),
    avatarUrl: '',
    followersText: String(creator?.xhsFollowers || ''),
    likedCount: 0,
    collectedCount: 0,
    ipLocation: '',
  };
  const base = buildDeterministicDiagnosis({
    profileSnapshot,
    recentNotesSample,
    onboardingProfile: creator?.onboardingProfile,
  });
  const llmEnhanced = await enhanceDiagnosisWithLlm({
    profileSnapshot,
    recentNotesSample,
    onboardingProfile: creator?.onboardingProfile,
    llmConfig,
  });
  const merged = llmEnhanced ? { ...base, ...llmEnhanced } : base;
  return {
    status: 'completed',
    source: 'manual_paste',
    fetchedAt,
    rawInput: cleanUserInput(rawInput || creator?.xhsAccountId || ''),
    xhsUserId: '',
    profileSnapshot,
    recentNotesSample,
    ...merged,
    accountDecisionLabel:
      ACCOUNT_DECISION_LABELS[merged.accountDecision] || ACCOUNT_DECISION_LABELS.upgrade_existing,
  };
}

async function enhanceDiagnosisWithLlm({
  profileSnapshot,
  recentNotesSample,
  onboardingProfile,
  llmConfig,
}) {
  if (!llmConfig?.enabled || !llmConfig?.apiKey) return null;
  const notesPreview = (recentNotesSample || [])
    .slice(0, 10)
    .map(
      (n, idx) =>
        `${idx + 1}. [${n.type === 'video' ? '视频' : '图文'}] ${n.title}（赞 ${n.likes} / 藏 ${n.collected} / 评 ${n.comments}）`
    )
    .join('\n');

  const raw = await callChatCompletion(llmConfig, {
    systemPrompt:
      '你是资深小红书 MCN 账号诊断专家。请严格只输出一个 JSON 对象，不要包含 markdown 或多余说明。字段：pastStyleSummary (string, 60-110字), weaknesses (string[], 3条具体问题), improvementSuggestions (string[], 3条实操改善建议), accountDecision ("upgrade_existing"|"pivot_existing"|"recommend_new")。',
    userPrompt: `博主现实职业：${onboardingProfile?.occupationCategory || ''} - ${onboardingProfile?.occupationDetail || ''}
博主自选亮点：${(onboardingProfile?.strengths || []).join('、') || '暂无'}
拍摄底线：露脸=${onboardingProfile?.boundaries?.canShowFace ? '可' : '不可'}，出声=${onboardingProfile?.boundaries?.canRecordVoice ? '可' : '不可'}，拍工作现场=${onboardingProfile?.boundaries?.canShootWorkplace ? '可' : '不可'}
小红书主页资料：昵称=${profileSnapshot.nickname || '未知'}，小红书号=${profileSnapshot.redId || '未知'}，粉丝=${profileSnapshot.followersText || '未知'}，获赞=${profileSnapshot.likedCount || 0}，收藏=${profileSnapshot.collectedCount || 0}，简介=${profileSnapshot.bio || '空'}
近期公开笔记：
${notesPreview || '（暂无公开笔记）'}`,
    temperature: 0.4,
    timeoutMs: 22_000,
  });

  const parsed = extractJsonObject(raw);
  if (!parsed || typeof parsed !== 'object') return null;
  const decision = ACCOUNT_DECISION_LABELS[parsed.accountDecision]
    ? parsed.accountDecision
    : 'upgrade_existing';
  return {
    ...(typeof parsed.pastStyleSummary === 'string' && parsed.pastStyleSummary.trim()
      ? { pastStyleSummary: parsed.pastStyleSummary.trim() }
      : {}),
    ...(Array.isArray(parsed.weaknesses) && parsed.weaknesses.length > 0
      ? { weaknesses: parsed.weaknesses.map((s) => String(s).trim()).filter(Boolean).slice(0, 4) }
      : {}),
    ...(Array.isArray(parsed.improvementSuggestions) && parsed.improvementSuggestions.length > 0
      ? {
          improvementSuggestions: parsed.improvementSuggestions
            .map((s) => String(s).trim())
            .filter(Boolean)
            .slice(0, 4),
        }
      : {}),
    accountDecision: decision,
    accountDecisionLabel: ACCOUNT_DECISION_LABELS[decision],
  };
}

export async function fetchAndDiagnoseXhsAccount({
  rawInput,
  creator,
  integrationConfig,
  llmConfig,
}) {
  const fetchedAt = getBeijingNow().label;
  const cleaned = cleanUserInput(rawInput || creator?.xhsAccountId || '');
  const token = String(
    integrationConfig?.justOneApiToken || process.env.JUSTONEAPI_TOKEN || ''
  ).trim();
  const baseUrl = String(
    integrationConfig?.justOneApiBaseUrl ||
      process.env.JUSTONEAPI_BASE_URL ||
      'https://api.justoneapi.com'
  ).replace(/\/+$/, '');

  if (!cleaned) {
    return {
      status: 'not_found',
      fetchedAt,
      rawInput: '',
      xhsUserId: '',
      profileSnapshot: null,
      recentNotesSample: [],
      pastStyleSummary: '尚未填写小红书号或主页链接',
      weaknesses: [],
      improvementSuggestions: [],
      accountDecision: 'upgrade_existing',
      accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
    };
  }

  if (!token) {
    return {
      status: 'pending_token',
      fetchedAt,
      rawInput: cleaned,
      xhsUserId: '',
      profileSnapshot: {
        nickname: creator?.xhsHandle?.replace(/^@/, '') || creator?.name || '',
        redId: cleaned,
        bio: '',
        avatarUrl: '',
        followersText: '',
        likedCount: 0,
        collectedCount: 0,
        ipLocation: '',
      },
      recentNotesSample: [],
      pastStyleSummary: '待后台配置 JustOneAPI Token 后即可自动抓取老号主页与近期笔记，也支持运营粘贴简介手动诊断。',
      weaknesses: ['暂未自动抓取历史笔记数据'],
      improvementSuggestions: ['在后台设置填入 JustOneAPI Token 后点击「重新抓取老号」，或手动粘贴主页简介快速诊断'],
      accountDecision: 'upgrade_existing',
      accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
    };
  }

  try {
    let xhsUserId = extractProfileIdFromText(cleaned);
    let searchHit = null;

    // 1. Resolve short share link (xhslink.com)
    const shortUrl = extractFirstUrl(cleaned, /https?:\/\/xhslink\.com\/[^\s]+/i);
    if (!xhsUserId && shortUrl) {
      const transferData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/share-url-transfer/v1', {
        shareUrl: shortUrl,
      });
      const redirectUrl = String(transferData?.redirect_url || transferData?.url || '').trim();
      xhsUserId = extractProfileIdFromText(redirectUrl);
      if (!xhsUserId) {
        const noteId = extractNoteIdFromText(redirectUrl);
        if (noteId) {
          const noteDetail = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-note-detail/v4', {
            noteId,
          }).catch(() => null);
          const author =
            noteDetail?.user ||
            noteDetail?.note_list?.[0]?.user ||
            noteDetail?.items?.[0]?.note_card?.user ||
            null;
          xhsUserId = String(author?.userid || author?.user_id || author?.id || '').trim();
        }
      }
    }

    // 2. If user pasted a direct note URL instead of a profile URL
    if (!xhsUserId) {
      const directNoteId = extractNoteIdFromText(cleaned);
      if (directNoteId) {
        const noteDetail = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-note-detail/v4', {
          noteId: directNoteId,
        }).catch(() => null);
        const author =
          noteDetail?.user ||
          noteDetail?.note_list?.[0]?.user ||
          noteDetail?.items?.[0]?.note_card?.user ||
          null;
        xhsUserId = String(author?.userid || author?.user_id || author?.id || '').trim();
      }
    }

    // 3. Search by Red ID or nickname
    if (!xhsUserId) {
      const keyword = cleaned.replace(/^@/, '').replace(/https?:\/\/\S+/g, '').trim() || cleaned;
      const searchData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/search-user/v2', {
        keyword,
        page: 1,
      });
      const users = Array.isArray(searchData?.users)
        ? searchData.users
        : Array.isArray(searchData?.items)
          ? searchData.items
          : [];
      const lowerKw = keyword.toLowerCase();
      searchHit =
        users.find((u) => String(u?.red_id || '').trim().toLowerCase() === lowerKw) ||
        users.find((u) => String(u?.desc || '').toLowerCase().includes(lowerKw)) ||
        users.find((u) => String(u?.name || '').trim().toLowerCase() === lowerKw) ||
        users[0] ||
        null;
      xhsUserId = String(searchHit?.id || searchHit?.userid || searchHit?.user_id || '').trim();
    }

    if (!xhsUserId) {
      return {
        status: 'not_found',
        fetchedAt,
        rawInput: cleaned,
        xhsUserId: '',
        profileSnapshot: null,
        recentNotesSample: [],
        pastStyleSummary: `未在小红书公开索引中精确找到「${cleaned}」，可能为新改号/私密账号或输入有误，请核对小红书号或在后台粘贴主页简介手动诊断。`,
        weaknesses: ['未检索到公开主页，暂无法自动评估历史笔记数据'],
        improvementSuggestions: ['确认小红书号未开启隐私隐藏，或直接复制个人主页分享链接重新抓取'],
        accountDecision: 'upgrade_existing',
        accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
      };
    }

    // 4. Fetch User Profile (v3 with v4 fallback)
    let userData = null;
    try {
      userData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user/v3', {
        userId: xhsUserId,
      });
    } catch {
      userData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user/v4', {
        userId: xhsUserId,
      }).catch(() => null);
    }

    // 5. Fetch Recent Notes (v4 with v2 fallback)
    let notesData = null;
    try {
      notesData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user-note-list/v4', {
        userId: xhsUserId,
      });
    } catch {
      notesData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user-note-list/v2', {
        userId: xhsUserId,
      }).catch(() => null);
    }

    const rawNotes = Array.isArray(notesData?.notes)
      ? notesData.notes
      : Array.isArray(notesData?.data?.notes)
        ? notesData.data.notes
        : [];
    const recentNotesSample = rawNotes
      .slice(0, 15)
      .map(normalizeNoteItem)
      .filter(Boolean);

    const nickname = String(
      userData?.nickname ||
        userData?.name ||
        userData?.share_info?.title ||
        searchHit?.name ||
        creator?.name ||
        ''
    ).trim();
    const redId = String(
      userData?.red_id || searchHit?.red_id || (!/https?:\/\//i.test(cleaned) ? cleaned : '') || ''
    ).trim();
    const bio = String(
      userData?.desc ||
        userData?.user_desc_info?.desc ||
        userData?.share_info?.content ||
        ''
    ).trim();
    const avatarUrl = String(
      userData?.images || userData?.imageb || searchHit?.image || ''
    ).trim();
    const followersRaw =
      userData?.fans ?? userData?.follower_count ?? searchHit?.sub_title ?? '';
    const followersText =
      typeof followersRaw === 'number'
        ? `${followersRaw}`
        : String(followersRaw || '').replace(/^粉丝\s*/, '').trim();

    const profileSnapshot = {
      nickname,
      redId,
      bio,
      avatarUrl,
      followersText,
      likedCount: normalizeNumber(userData?.liked ?? userData?.liked_count ?? 0),
      collectedCount: normalizeNumber(userData?.collected ?? userData?.collected_count ?? 0),
      ipLocation: String(userData?.ip_location || userData?.location || '').trim(),
      officialVerify: String(userData?.red_official_verify_content || '').trim(),
    };

    const base = buildDeterministicDiagnosis({
      profileSnapshot,
      recentNotesSample,
      onboardingProfile: creator?.onboardingProfile,
    });
    const llmEnhanced = await enhanceDiagnosisWithLlm({
      profileSnapshot,
      recentNotesSample,
      onboardingProfile: creator?.onboardingProfile,
      llmConfig,
    });
    const merged = llmEnhanced ? { ...base, ...llmEnhanced } : base;

    return {
      status: 'completed',
      source: 'justoneapi',
      fetchedAt,
      rawInput: cleaned,
      xhsUserId,
      profileSnapshot,
      recentNotesSample: recentNotesSample.slice(0, 10),
      ...merged,
      accountDecisionLabel:
        ACCOUNT_DECISION_LABELS[merged.accountDecision] || ACCOUNT_DECISION_LABELS.upgrade_existing,
    };
  } catch (err) {
    return {
      status: 'failed',
      fetchedAt,
      rawInput: cleaned,
      xhsUserId: '',
      error: String(err?.message || '抓取异常'),
      profileSnapshot: null,
      recentNotesSample: [],
      pastStyleSummary: `自动抓取小红书主页暂未成功（${err?.message || '网络波动'}），运营可在后台点击「重新抓取」或手动粘贴简介生成诊断。`,
      weaknesses: ['自动抓取暂未完成，建议运营复核或手动补充主页信息'],
      improvementSuggestions: ['点击后台「重新抓取老号」重试，或粘贴主页简介与 3 条标题快速出报告'],
      accountDecision: 'upgrade_existing',
      accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
    };
  }
}
