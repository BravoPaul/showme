import { callChatCompletion, extractJsonObject } from './llmService.mjs';
import { cleanChineseSpeechSpacing, extractCompleteClause } from '../microTaskEngine.mjs';
import { sliceChars } from '../utils/ids.mjs';

function buildDeterministicFallback({ cleanText, targetType, decision }) {
  if (!cleanText) {
    return {
      headline:
        decision === 'approve'
          ? '审核通过'
          : targetType === 'xhs_post'
            ? '需调整优化后重审'
            : '请按要求补充素材',
      aiTracePoints: [],
      actionItems: [],
      gentleBloggerTip:
        decision === 'approve'
          ? ''
          : '请参考审核语音或补充更自然具体的实拍细节后再提交',
      organizedBy: 'rule_fallback',
    };
  }

  const segments = cleanText
    .split(/[。！？!?；;\n]+/)
    .map((s) => s.replace(/^(嗯+|呃+|啊+|那个|就是说|我觉得|感觉|然后)+[，,、\s]*/g, '').trim())
    .filter((s) => s.length >= 3);

  const primaryList = segments.length > 0 ? segments : [cleanText];
  const aiTracePoints = [];
  const actionItems = [];

  for (const seg of primaryList) {
    if (/(ai|AI|机器|生硬|太假|套路|不像|违和|书面|爹味|翻译腔|人设|口吻|痕迹)/.test(seg)) {
      aiTracePoints.push(sliceChars(seg, 0, 48));
    } else {
      actionItems.push(sliceChars(seg, 0, 48));
    }
  }

  if (actionItems.length === 0 && aiTracePoints.length > 0) {
    actionItems.push(`按上述问题微调语气与细节：${sliceChars(aiTracePoints[0], 0, 34)}`);
  } else if (actionItems.length === 0) {
    actionItems.push(sliceChars(cleanText, 0, 48));
  }

  const headline = sliceChars(
    extractCompleteClause(primaryList[0] || cleanText, 20).replace(/[。！？!?，,；;]$/g, ''),
    0,
    20
  );

  const gentleBloggerTip =
    decision === 'approve'
      ? ''
      : sliceChars(
          `辛苦微调一下：${(actionItems[0] || primaryList[0] || cleanText).replace(/[。！？!?]+$/g, '')}，调整后重交即可`,
          0,
          64
        );

  return {
    headline: headline || (decision === 'approve' ? '审核通过' : '需按意见微调'),
    aiTracePoints: aiTracePoints.slice(0, 4),
    actionItems: actionItems.slice(0, 5),
    gentleBloggerTip,
    organizedBy: 'rule_fallback',
  };
}

/**
 * 将运营随性口语化的语音转写/速记统一提炼为结构化审核结论：
 * - 保留原声与原话不丢失；
 * - 自动拆分「疑似 AI 痕迹/人设偏离点」与「可执行修改动作」；
 * - 若是打回真实素人博主的日常微任务，同时生成温和礼貌的对外提示语。
 */
export async function structureCasualVoiceReview({
  rawTranscript = '',
  targetType = 'xhs_post',
  title = '',
  body = '',
  creatorName = '',
  niche = '',
  decision = 'needs_revision',
  llmConfig = null,
} = {}) {
  const cleanText = cleanChineseSpeechSpacing(rawTranscript);
  const fallback = buildDeterministicFallback({ cleanText, targetType, decision });

  if (!cleanText || !llmConfig?.enabled) {
    return fallback;
  }

  const systemPrompt = `你是 ShowMe 小红书内容审核总编助理。运营人员刚用非常随性、口语化、碎碎念的语音点评了一篇小红书${
    targetType === 'xhs_post' ? '成稿笔记' : '博主交稿素材'
  }。
请忠实于运营原意，把杂乱口语提炼成干净的结构化 JSON（严禁编造运营没提过的硬伤，去掉“嗯、呃、那个”等口头禅）：
只输出合法 JSON，格式如下：
{
  "headline": "18字以内的核心结论摘要",
  "aiTracePoints": ["运营指出的AI痕迹、机器感或不像原博主人设的具体点（没有则填[]）"],
  "actionItems": ["可直接执行的修改动作（按配图/标题/正文/标签归纳，每条36字内，最多4条）"],
  "gentleBloggerTip": "如果打回给真实博主看的一句温和清晰重做指引（45字内，不带内部吐槽情绪；通过时填\"\"）"
}`;

  const userPrompt = [
    `目标博主：${creatorName || '未知'}（赛道：${niche || '小红书内容'}）`,
    `审核决定：${decision === 'approve' ? '通过（附复盘备注）' : '需修改 / 打回'}`,
    title ? `内容标题：${sliceChars(title, 0, 30)}` : '',
    body ? `内容摘要：${sliceChars(body.replace(/\s+/g, ' '), 0, 140)}` : '',
    `运营随口语音原话：${cleanText}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const raw = await callChatCompletion(llmConfig, {
      systemPrompt,
      userPrompt,
      temperature: 0.2,
      timeoutMs: 18_000,
      primaryTimeoutMs: 14_000,
      reasoningEffort: 'low',
    });
    const parsed = extractJsonObject(raw);
    if (!parsed || typeof parsed !== 'object') {
      return fallback;
    }

    const headline = sliceChars(String(parsed.headline || '').trim(), 0, 22) || fallback.headline;
    const aiTracePoints = Array.isArray(parsed.aiTracePoints)
      ? parsed.aiTracePoints
          .map((s) => sliceChars(String(s || '').trim(), 0, 60))
          .filter(Boolean)
          .slice(0, 4)
      : fallback.aiTracePoints;
    const actionItems = Array.isArray(parsed.actionItems)
      ? parsed.actionItems
          .map((s) => sliceChars(String(s || '').trim(), 0, 60))
          .filter(Boolean)
          .slice(0, 5)
      : fallback.actionItems;
    const gentleBloggerTip =
      decision === 'approve'
        ? ''
        : sliceChars(String(parsed.gentleBloggerTip || '').trim(), 0, 72) ||
          fallback.gentleBloggerTip;

    return {
      headline,
      aiTracePoints,
      actionItems: actionItems.length > 0 ? actionItems : fallback.actionItems,
      gentleBloggerTip,
      organizedBy: 'llm',
    };
  } catch {
    return fallback;
  }
}

export function formatStructuredReviewSummary(opsReview) {
  if (!opsReview) return '';
  const st = opsReview.aiStructured;
  const parts = [];
  if (st?.headline) parts.push(st.headline);
  if (Array.isArray(st?.aiTracePoints) && st.aiTracePoints.length > 0) {
    parts.push(`AI痕迹：${st.aiTracePoints.join('；')}`);
  }
  if (Array.isArray(st?.actionItems) && st.actionItems.length > 0) {
    parts.push(`修改：${st.actionItems.join('；')}`);
  }
  if (parts.length > 0) return parts.join(' ｜ ');
  return String(opsReview.rawTranscript || '').trim();
}
