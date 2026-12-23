import test from 'node:test';
import assert from 'node:assert/strict';
import { buildManualEditedResearchMaterial } from '../server/services/contentResearchAgent.mjs';
import {
  computeTopicOrchestrationFingerprint,
  getCachedTopicOrchestration,
} from '../server/services/creatorContextCacheService.mjs';

test('v5.6.2 buildManualEditedResearchMaterial parses markdown, increments version, handles short text and rejects empty', () => {
  assert.throws(
    () => buildManualEditedResearchMaterial({ fullResearchText: '   ' }),
    /素材内容不能为空/
  );

  const md = [
    '> 核心结论：传明酸温和无光敏，日常选 2%-3% 即可。',
    '',
    '## 一、作用机制',
    '- 拦截上游炎症信号，减少红黑痘印形成',
    '- 与烟酰胺复配可兼顾退红与提亮',
    '',
    '## 二、使用频率',
    '- 新手第 1 周隔晚使用，耐受后早晚均可',
    '- 白天必须严格涂抹广谱防晒',
  ].join('\n');

  const edited = buildManualEditedResearchMaterial({
    previousMaterial: {
      version: 2,
      depthType: 'deep_guide',
      safetyNotes: ['普通化妆品不得宣称医学根治'],
      revisionHistory: [{ id: 'resrev-1', version: 1, at: '2026-12-23', actor: '系统', instruction: '初始生成', generatedBy: 'llm' }],
    },
    fullResearchText: md,
    fallbackTitle: '传明酸指南',
    actor: '运营A',
  });

  assert.equal(edited.version, 3);
  assert.equal(edited.generatedBy, 'manual');
  assert.equal(edited.status, 'ready');
  assert.equal(edited.sections.length, 2);
  assert.equal(edited.sections[0].heading, '一、作用机制');
  assert.equal(edited.revisionHistory.length, 2);
  assert.equal(edited.revisionHistory[1].generatedBy, 'manual');
  assert.equal(edited.revisionHistory[1].actor, '运营A');
  assert.deepEqual(edited.safetyNotes, ['普通化妆品不得宣称医学根治']);

  const shortEdited = buildManualEditedResearchMaterial({
    previousMaterial: edited,
    fullResearchText: '只保留核心提醒：先耳后测试，白天防晒。',
    fallbackTitle: '传明酸指南',
    actor: '运营B',
  });
  assert.equal(shortEdited.version, 4);
  assert.equal(shortEdited.generatedBy, 'manual');
  assert.equal(shortEdited.sections.length, 1);
  assert.equal(shortEdited.sections[0].heading, '修订内容');
});

test('v5.6.2 getCachedTopicOrchestration persists across creatorFingerprint changes and expiry, invalidates only on topic edit', () => {
  const topic = {
    id: 'topic-1',
    creatorId: 'c-1',
    title: '油痘肌精简护肤早晚怎么搭',
    summary: '讲清早晚极简步骤',
    noteGoalCard: {
      contentFormat: 'image_post',
      noteGoal: '帮助新手避坑',
      titleDraft: '油痘肌早晚精简护肤',
      angle: '成分党极简流程',
      outlinePoints: ['早间控油防晒', '晚间温和清洁'],
      coverDirection: '备忘录清单封面',
    },
  };
  const db = {
    topicOrchestrationCache: {
      'topic-1:image_post': {
        cacheKey: 'topic-1:image_post',
        creatorId: 'c-1',
        creatorFingerprint: 'old-fp-before-diff-sync',
        topicFingerprint: computeTopicOrchestrationFingerprint(topic),
        suggestion: { taskTitle: '拍洁面和防晒实拍图', usedLlm: true },
        savedAt: '2026-12-01 10:00:00',
        lastHitAt: 0,
        expiresAt: '2020-01-01T00:00:00.000Z',
      },
    },
  };

  // Must still hit even with new creatorFingerprint AND expired timestamp
  const hit = getCachedTopicOrchestration(db, {
    topic,
    contentFormat: 'image_post',
    creatorFingerprint: 'new-fp-after-diff-sync',
    llmEnabled: true,
  });
  assert.ok(hit);
  assert.equal(hit.taskTitle, '拍洁面和防晒实拍图');

  // Must invalidate when topic content itself is edited
  const editedTopic = { ...topic, title: '干敏肌冬季修护怎么搭' };
  const miss = getCachedTopicOrchestration(db, {
    topic: editedTopic,
    contentFormat: 'image_post',
    creatorFingerprint: 'new-fp-after-diff-sync',
    llmEnabled: true,
  });
  assert.equal(miss, null);
});
