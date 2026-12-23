import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildReferenceNoteSnapshot,
  generatePostFromReferenceNote,
} from '../server/services/referenceNoteService.mjs';
import { planPostFromTopic } from '../server/microTaskEngine.mjs';

function makeFixtures() {
  const org = { id: 'org-test', orgName: '测试机构', forbiddenWords: [] };
  const creator = {
    id: 'creator-test',
    orgId: org.id,
    name: '成分党馒馒子',
    xhsHandle: '@成分党馒馒子',
    niche: '油痘肌护肤',
    onboardingProfile: { occupationDetail: '油痘肌成分党', boundaries: { canShowFace: false } },
  };
  const referenceNote = {
    noteId: '6a7d5bb7000000002402f316',
    title: '90%的人看完这篇才真的用对小棕瓶',
    authorNickname: '护肤老司机',
    type: 'normal',
    likes: 1675,
    collected: 980,
    comments: 142,
    coverUrl: 'https://example.com/cover.jpg',
    images: [
      'https://example.com/img1.jpg',
      'https://example.com/img2.jpg',
      'https://example.com/img1.jpg',
      'https://example.com/img3.jpg',
    ],
    sourceUrl: 'https://www.xiaohongshu.com/explore/6a7d5bb7000000002402f316',
    fullDesc:
      '很多人用精华一直觉得没效果，其实顺序和用量都搞反了。晚上洁面后趁脸微湿先按两滴，先修护再锁水，坚持两周肤感稳很多。',
    tags: ['#小棕瓶', '#修护精华'],
    topComments: [
      { content: '油敏肌晚上用会不会太黏腻闷痘？', likes: 88 },
      { content: '和传明酸能不能叠加呀？', likes: 56 },
    ],
    fetchedAt: '2026-12-23 18:00:00',
  };
  const db = {
    llmConfig: { enabled: false },
    organizations: [org],
    creators: [creator],
    xhsPosts: [],
    microTasks: [],
    contentTopics: [],
    xhsForbiddenWords: {
      rules: [
        { word: '泛红', replacement: '红红敏敏', category: 'efficacy', enabled: true },
        { word: '药物', replacement: '专业护理', category: 'medical', enabled: true },
      ],
    },
  };
  return { org, creator, referenceNote, db };
}

test('buildReferenceNoteSnapshot preserves deduplicated images and fullDesc for 1:1 original preview', () => {
  const { referenceNote } = makeFixtures();
  const snap = buildReferenceNoteSnapshot(referenceNote);
  assert.equal(snap.noteId, referenceNote.noteId);
  assert.equal(snap.authorNickname, '护肤老司机');
  assert.deepEqual(snap.images, [
    'https://example.com/img1.jpg',
    'https://example.com/img2.jpg',
    'https://example.com/img3.jpg',
  ]);
  assert.ok(snap.fullDesc.includes('坚持两周肤感稳很多'));
  assert.equal(snap.tags.length >= 2, true);
});

test('generatePostFromReferenceNote with dualVersions preserves original draft as V1 and appends strict + ai_upgrade', async () => {
  const { org, creator, referenceNote, db } = makeFixtures();
  const post = {
    id: 'xp-orig-1',
    creatorId: creator.id,
    dateStr: '2026-12-23',
    contentFormat: 'image_post',
    title: '我原本的精华实测稿',
    coverHeadline: '精华怎么用',
    body: '这是我原本已经写好的第一版草稿正文，不能在仿写时被覆盖丢失。',
    tags: ['#原稿标签'],
    imageUrls: ['https://example.com/orig.jpg'],
    coverUrl: 'https://example.com/orig.jpg',
    publishStatus: 'pending_confirm',
    styleCandidates: [],
    aiContentMaterial: {
      summary: '夜间修护重点看耐受度与肤感叠加顺序',
      fullResearchText: '油敏肌可先局部试用再全脸建立耐受，避免和高浓度酸类同一晚硬叠。',
      depthType: 'deep_guide',
      version: 1,
    },
  };
  db.xhsPosts.push(post);

  const res = await generatePostFromReferenceNote({
    referenceNote,
    creator,
    org,
    db,
    post,
    mode: 'append_candidate',
    dualVersions: true,
    extraNotes: '重点讲清泛红避坑，不要提药物',
  });

  assert.equal(res.candidates.length, 2);
  assert.equal(res.candidate.id, res.candidates[0].id);
  assert.equal(post.styleCandidates.length, 3);

  // V1 original preserved
  assert.equal(post.styleCandidates[0].styleId, 'original_draft');
  assert.equal(post.styleCandidates[0].styleLabel, '原稿');
  assert.equal(post.styleCandidates[0].title, '我原本的精华实测稿');
  assert.equal(post.styleCandidates[0].body, '这是我原本已经写好的第一版草稿正文，不能在仿写时被覆盖丢失。');

  // V2 strict & V3 AI upgrade
  const [strictCand, upgradeCand] = [post.styleCandidates[1], post.styleCandidates[2]];
  assert.equal(strictCand.kind, 'reference_note_style');
  assert.equal(strictCand.styleLabel, '严格仿写');
  assert.equal(upgradeCand.kind, 'reference_note_ai_upgrade');
  assert.equal(upgradeCand.styleLabel, 'AI 综合优化');
  assert.notEqual(strictCand.body, upgradeCand.body);
  assert.ok(upgradeCand.body.includes('油敏肌晚上用会不会太黏腻闷痘'));

  // Forbidden word replacement applied to both versions
  for (const c of [strictCand, upgradeCand]) {
    assert.equal(c.body.includes('泛红'), false);
    assert.equal(c.body.includes('药物'), false);
    assert.equal(c.body.includes('红红敏敏'), true);
  }

  // Reference snapshot persisted on post with images & fullDesc
  assert.equal(post.referenceNoteId, referenceNote.noteId);
  assert.equal(post.referenceNoteSnapshot.images.length, 3);
  assert.ok(post.referenceNoteSnapshot.fullDesc.includes('很多人用精华一直觉得没效果'));

  // Second dual imitation should NOT duplicate original draft
  const res2 = await generatePostFromReferenceNote({
    referenceNote,
    creator,
    org,
    db,
    post,
    mode: 'append_candidate',
    dualVersions: true,
    extraNotes: '二次补充干皮秋冬思路',
  });
  assert.equal(res2.candidates.length, 2);
  assert.equal(
    post.styleCandidates.filter((c) => c.styleId === 'original_draft').length,
    1
  );
  assert.equal(post.styleCandidates.length, 5);
});

test('planPostFromTopic allows skipping task to generate pending_confirm note directly', async () => {
  const { org, creator, db } = makeFixtures();
  const topic = {
    id: 'topic-skip-1',
    orgId: org.id,
    creatorId: creator.id,
    title: '冬天干敏肌怎么精简修护',
    summary: '讲清洁面后三步修护顺序，不堆多余猛料',
    suggestedTitleHook: '干敏肌冬天精简修护',
    status: 'selected',
  };
  db.contentTopics.push(topic);

  const res = await planPostFromTopic({
    db,
    topic,
    creator,
    org,
    editedBy: '运营测试',
    payload: {
      dateStr: '2026-12-23',
      contentFormat: 'image_post',
      title: '干敏肌冬天精简修护',
      needTask: false,
      enforceOneToOne: false,
      generateDraftNow: true,
      contentPlan: {
        angle: '精简三步稳住换季状态',
        outlinePoints: ['洁面不过度', '修护打底', '锁水面霜'],
        targetKeywords: ['干敏肌', '精简护肤'],
      },
    },
  });

  assert.equal(res.task, null);
  assert.equal(db.microTasks.length, 0);
  assert.ok(res.post);
  assert.equal(res.post.publishStatus, 'pending_confirm');
  assert.equal((res.post.sourceTaskIds || []).length, 0);
  assert.ok(String(res.post.title || '').trim().length > 0);
  assert.ok(String(res.post.body || '').trim().length > 0);
  assert.equal(topic.status, 'in_progress');
});
