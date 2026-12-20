import { callChatCompletion, extractJsonObject } from './llmService.mjs';
import { getBeijingNow, getTodayDateStr } from '../utils/time.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';

export const PERSONA_DISCOVERY_QUESTIONS = [
  // 真实经历与转折 (4)
  {
    dimension: '真实经历与转折',
    category: '真实经历',
    title: '聊聊你是怎么走上现在这行或开始做这个方向的？',
    instruction: '像跟朋友聊天一样说 1~2 句最真实的起因或转折就行，不用发小红书。',
  },
  {
    dimension: '真实经历与转折',
    category: '真实经历',
    title: '过去一年里，你踩过最值回票价的一次坑是什么？',
    instruction: '随便讲一件让你印象深的踩坑经历，越真实以后帮你写稿越像你本人。',
  },
  {
    dimension: '真实经历与转折',
    category: '真实经历',
    title: '哪一次被夸或帮到别人，让你觉得现在做的事特别值？',
    instruction: '1~2 句还原一下当时的小细节就行，不用端着讲大道理。',
  },
  {
    dimension: '真实经历与转折',
    category: '真实经历',
    title: '刚入行/刚开始时的自己，跟现在最大的观念变化是什么？',
    instruction: '以前信以为真、现在觉得完全不是那么回事的一件事是什么？',
  },
  // 态度与雷区 (4)
  {
    dimension: '态度与雷区',
    category: '人设标签',
    title: '你平时刷内容时，最讨厌哪种“假大空”或营销话术？',
    instruction: '点名 1~2 个你一听就想划走的词或套路，以后 AI 写稿会自动帮你避开。',
  },
  {
    dimension: '态度与雷区',
    category: '商业偏好',
    title: '哪一类产品或推广方式，给再多钱你也不会接？',
    instruction: '直接说你的底线和原则，我们后续筛商单和规划选题会严格按这个避雷。',
  },
  {
    dimension: '态度与雷区',
    category: '人设标签',
    title: '你这个领域里，外行最容易误解你的一件事是什么？',
    instruction: '一句大实话帮外行纠个偏，特别适合拿来做你专属的差异化人设。',
  },
  {
    dimension: '态度与雷区',
    category: '表达习惯',
    title: '如果有人无脑吹某个网红爆款，你的第一反应是啥？',
    instruction: '按你平时私下跟闺蜜/哥们吐槽的真实语气说 1 句就行。',
  },
  // 表达习惯与口头禅 (4)
  {
    dimension: '表达习惯与口头禅',
    category: '表达习惯',
    title: '你安利朋友买好东西时，第一句通常会怎么开口？',
    instruction: '照着你发微信的真实习惯打出来或录一句，AI 会记住你的口吻。',
  },
  {
    dimension: '表达习惯与口头禅',
    category: '表达习惯',
    title: '平时聊天你是偏“直率毒舌”“理性省流”还是“温柔陪聊”？',
    instruction: '顺带举个你平时爱用的小口头禅（比如“说句大实话”“省流总结”）。',
  },
  {
    dimension: '表达习惯与口头禅',
    category: '表达习惯',
    title: '劝人避坑的时候，你是喜欢直接劝退还是温和提醒？',
    instruction: '说说如果好友想买不适合她的东西，你会怎么发微信劝住她。',
  },
  {
    dimension: '表达习惯与口头禅',
    category: '表达习惯',
    title: '你平时发朋友圈爱用长句子还是短句换行？爱不爱加感叹号？',
    instruction: '一句话描述你的真实打字习惯，后续稿件会更贴合你本人节奏。',
  },
  // 日常高频场景与物件 (4)
  {
    dimension: '日常高频场景与物件',
    category: '真实经历',
    title: '每天出门包里或桌面上，绝对离不开哪 2 件小东西？',
    instruction: '随口说名字和离不开的原因就行，以后做日常植入最自然。',
  },
  {
    dimension: '日常高频场景与物件',
    category: '真实经历',
    title: '你一天里最放松、最爱待在哪个小角落？',
    instruction: '书桌、咖啡店窗边、阳台还是厨房？随便描述 1 句画面。',
  },
  {
    dimension: '日常高频场景与物件',
    category: '真实经历',
    title: '忙碌了一整天，你晚上回家第一件习惯做的事是什么？',
    instruction: '越生活化越真实，能帮 AI 写出有烟火气的好开头。',
  },
  {
    dimension: '日常高频场景与物件',
    category: '真实经历',
    title: '最近一个月你复购或花得最不后悔的一笔小钱是什么？',
    instruction: '哪怕几十块钱的小物件或服务也行，讲讲为什么觉得值。',
  },
  // 粉丝画像与高频私信 (4)
  {
    dimension: '粉丝画像与高频私信',
    category: '人设标签',
    title: '平时身边朋友或粉丝，找你问得最多的 1~2 个问题是什么？',
    instruction: '这些高频提问本身就是最容易出爆款的真实需求金矿。',
  },
  {
    dimension: '粉丝画像与高频私信',
    category: '人设标签',
    title: '你觉得真正会长期关注你的人，通常是哪一类人？',
    instruction: '年龄段、处境或性格特征都可以，想到啥说啥。',
  },
  {
    dimension: '粉丝画像与高频私信',
    category: '真实经历',
    title: '有没有哪句粉丝或客户的留言让你一直记到现在？',
    instruction: '简单复述大意就行，这往往是你最核心的信任资产。',
  },
  {
    dimension: '粉丝画像与高频私信',
    category: '人设标签',
    title: '如果有人只能用 3 个词形容你，你最希望是哪 3 个词？',
    instruction: '写下 3 个真真实实贴合你的词，不一定要高大上。',
  },
  // 商业偏好与合作底线 (4)
  {
    dimension: '商业偏好与合作底线',
    category: '商业偏好',
    title: '未来半年，你最想在小红书上重点深耕哪 1~2 个细分方向？',
    instruction: '告诉我们你真正愿意长期聊的话题，选题会更贴着你的兴趣走。',
  },
  {
    dimension: '商业偏好与合作底线',
    category: '商业偏好',
    title: '如果接品牌商单，你觉得哪种植入方式最让你自己舒服不尴尬？',
    instruction: '比如实测优缺点、日常顺带出镜、清单盘点或者专业科普。',
  },
  {
    dimension: '商业偏好与合作底线',
    category: '商业偏好',
    title: '有没有哪些品牌调性或赛道是你特别期待合作的？',
    instruction: '随便列 1~2 类（比如重设计感、实用平价、专业口碑等）。',
  },
  {
    dimension: '商业偏好与合作底线',
    category: '商业偏好',
    title: '你平时创作时，更舒服的方式是“拍图文写感受”还是“对着镜头口播”？',
    instruction: '顺带说一句原因，后续排内容形态时会优先顺着你的强项来。',
  },
];

export function pickNextPersonaQuestion(creator, db) {
  const usedTitles = new Set(
    (db.microTasks || [])
      .filter((t) => t.creatorId === creator.id && t.taskKind === 'persona_discovery')
      .map((t) => String(t.title || '').trim())
  );
  const fresh = PERSONA_DISCOVERY_QUESTIONS.filter((q) => !usedTitles.has(q.title));
  if (fresh.length > 0) {
    return fresh[Math.floor(Math.random() * fresh.length)];
  }
  return PERSONA_DISCOVERY_QUESTIONS[Math.floor(Math.random() * PERSONA_DISCOVERY_QUESTIONS.length)];
}

export function createPersonaDiscoveryTaskObject({ creator, db, dateStr = getTodayDateStr() }) {
  const q = pickNextPersonaQuestion(creator, db);
  const canRecordVoice = creator?.onboardingProfile?.boundaries?.canRecordVoice !== false;
  const existingToday = (db.microTasks || []).filter(
    (t) => t.creatorId === creator.id && t.dateStr === dateStr
  );
  const maxSeq = existingToday.reduce((m, t) => Math.max(m, Number(t.seqNo || 0)), 0);
  return {
    id: makeId('mt'),
    creatorId: creator.id,
    dateStr,
    seqNo: maxSeq + 1,
    taskKind: 'persona_discovery',
    personaDimension: q.dimension,
    title: q.title,
    instruction: canRecordVoice
      ? `${q.instruction}（支持 1 句语音或打字，不用配图）`
      : `${q.instruction}（打字 1~2 句即可，无需录音或配图）`,
    requirements: {
      requireImage: false,
      minImages: 0,
      maxImages: 1,
      requireTextOrVoice: true,
      minChars: 6,
    },
    rewardTokens: 15,
    reviewRule: {
      mode: 'ai_auto',
      criteriaPrompt: '人设了解题由 AI 自动质检有效回答并提炼结构化记忆写入博主人设记忆库，免占人工审核队列。',
      mustContainAny: [],
    },
    status: 'pending',
    createdBy: 'ai',
    createdAt: getBeijingNow().label,
  };
}

export function ensureOrPickPersonaDiscoveryTask({ creator, db, dateStr = getTodayDateStr() }) {
  db.microTasks = Array.isArray(db.microTasks) ? db.microTasks : [];
  const existingPending = db.microTasks.find(
    (t) =>
      t.creatorId === creator.id &&
      t.taskKind === 'persona_discovery' &&
      t.status === 'pending'
  );
  if (existingPending) return { task: existingPending, created: false };
  const task = createPersonaDiscoveryTaskObject({ creator, db, dateStr });
  db.microTasks.push(task);
  return { task, created: true };
}

export function skipPersonaDiscoveryTask({ task, creator, db }) {
  const now = getBeijingNow().label;
  task.status = 'skipped';
  task.skippedAt = now;
  task.skippedReason = '博主跳过该人设了解题（不占日常换题次数）';
  const nextTask = createPersonaDiscoveryTaskObject({ creator, db, dateStr: getTodayDateStr() });
  db.microTasks.push(nextTask);
  return { skippedTask: task, nextTask };
}

function isLowQualityPersonaAnswer(text, hasAudio) {
  if (hasAudio) return false;
  const clean = String(text || '').replace(/[\s\p{P}\p{S}]/gu, '');
  if (clean.length < 6) return true;
  // Detect repeated single char gibberish like "aaaaaa" / "111111"
  const uniqueChars = new Set([...clean]);
  if (uniqueChars.size <= 2 && clean.length >= 6) return true;
  if (/^(asdf|qwer|zxcv|test|123456|哈哈哈+)$/i.test(clean)) return true;
  return false;
}

export async function evaluatePersonaDiscoverySubmission({
  task,
  creator,
  db,
  inputText,
  audioUrl,
  audioDurationSec,
  asrTranscript,
  llmConfig,
}) {
  const now = getBeijingNow().label;
  const effectiveText = String(inputText || asrTranscript || '').trim();
  const hasAudio = Boolean(audioUrl);

  task.submission = {
    imageUrls: [],
    inputText: effectiveText,
    ...(hasAudio ? { audioUrl, audioDurationSec: Number(audioDurationSec || 1) } : {}),
    ...(asrTranscript ? { asrTranscript } : {}),
    submittedAt: now,
  };

  if (isLowQualityPersonaAnswer(effectiveText, hasAudio)) {
    task.status = 'rejected';
    task.reviewResult = {
      passed: false,
      statusText: '内容稍微有点短啦～再多说 1 句真实想法，AI 才能更准确记住你的风格哦',
      internalNote: '人设了解题 AI 质检：有效信息不足',
      reviewedBy: 'ai',
      reviewedAt: now,
      rewardedTokens: 0,
    };
    return { passed: false, memoriesAdded: [], rewardedTokens: 0, task };
  }

  const validCats = ['人设标签', '表达习惯', '真实经历', '商业偏好'];
  const qMeta = PERSONA_DISCOVERY_QUESTIONS.find((q) => q.dimension === task.personaDimension);
  const defaultCategory = qMeta?.category || '人设标签';
  let extracted = [];

  if (
    llmConfig?.enabled &&
    (String(llmConfig?.geminiApiKey || '').trim() || String(llmConfig?.apiKey || '').trim()) &&
    effectiveText
  ) {
    try {
      const raw = await callChatCompletion(llmConfig, {
        systemPrompt:
          '你是博主人设记忆提炼助手。请从博主的轻松回答中提炼 1~2 条简洁、可复用的结构化记忆（每条 12~48 字）。不要编造原话没有的信息。只返回合法 JSON：{"valid":true,"memories":[{"category":"人设标签|表达习惯|真实经历|商业偏好","content":"提炼后的记忆"}]}',
        userPrompt: `提问维度：${task.personaDimension || '通用'}\n提问：${task.title}\n博主回答：${effectiveText}`,
        temperature: 0.2,
        timeoutMs: 14_000,
      });
      const parsed = extractJsonObject(raw);
      if (parsed && parsed.valid === false) {
        task.status = 'rejected';
        task.reviewResult = {
          passed: false,
          statusText: '没太看懂这句想法～随便举个小例子再发一次就行',
          internalNote: 'LLM 判定回答无有效信息',
          reviewedBy: 'ai',
          reviewedAt: now,
          rewardedTokens: 0,
        };
        return { passed: false, memoriesAdded: [], rewardedTokens: 0, task };
      }
      if (Array.isArray(parsed?.memories)) {
        extracted = parsed.memories
          .map((m) => ({
            category: validCats.includes(m?.category) ? m.category : defaultCategory,
            content: sliceChars(String(m?.content || '').trim(), 0, 100),
          }))
          .filter((m) => m.content.length >= 4)
          .slice(0, 2);
      }
    } catch {
      // fall through to deterministic extraction
    }
  }

  if (extracted.length === 0) {
    extracted = [
      {
        category: defaultCategory,
        content: effectiveText
          ? `${task.personaDimension || '人设洞察'}：${sliceChars(effectiveText, 0, 68)}`
          : `已提交原声语音回应「${sliceChars(task.title, 0, 20)}」（${Number(audioDurationSec || 1)}秒）`,
      },
    ];
  }

  creator.memories = Array.isArray(creator.memories) ? creator.memories : [];
  const memoriesAdded = [];
  for (const item of extracted) {
    if (creator.memories.some((m) => m.content === item.content)) continue;
    const mem = {
      id: makeId('mem'),
      category: item.category,
      content: item.content,
      source: 'persona_discovery',
      originTaskId: task.id,
      learnedAt: now,
    };
    creator.memories.unshift(mem);
    memoriesAdded.push(mem);
  }
  creator.memories = creator.memories.slice(0, 40);
  if (memoriesAdded.length > 0) {
    creator.understandingScore = Math.min(99, Number(creator.understandingScore || 45) + 3);
  }

  const reward = Number(task.rewardTokens || 15);
  if (!task.rewardGranted) {
    task.rewardGranted = true;
    creator.tokenBalance = Number(creator.tokenBalance || 0) + reward;
    creator.tokenLedger = Array.isArray(creator.tokenLedger) ? creator.tokenLedger : [];
    creator.tokenLedger.unshift({
      id: makeId('tl'),
      time: now,
      delta: reward,
      reason: `完成人设了解题「${sliceChars(task.title, 0, 18)}」`,
      pool: 'personal',
    });
    creator.tokenLedger = creator.tokenLedger.slice(0, 50);
  }

  task.status = 'approved';
  task.reviewResult = {
    passed: true,
    statusText: 'AI 已记住你的偏好啦，以后写稿会越来越像你',
    internalNote: `人设了解题 AI 自动入库：新增 ${memoriesAdded.length} 条记忆`,
    reviewedBy: 'ai',
    reviewedAt: now,
    rewardedTokens: reward,
  };

  return { passed: true, memoriesAdded, rewardedTokens: reward, task };
}
