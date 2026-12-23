import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanXhsAccountInput,
  extractShareTitleHint,
  fetchSingleXhsNoteDetail,
  resetXhsDataProvider,
  setShortUrlResolver,
  setXhsDataProvider,
} from '../server/services/justOneXhsService.mjs';

test('v5.7.2 cleanXhsAccountInput & extractShareTitleHint tolerate messy Xiaohongshu share blurbs', () => {
  const realShare =
    '90%的人看完这篇才真的用对小棕瓶 https://xhslink.com/o/4lY7ErSUnRI 【小红书】里有答案，快去围观~';
  assert.equal(cleanXhsAccountInput(realShare), 'https://xhslink.com/o/4lY7ErSUnRI');
  assert.equal(extractShareTitleHint(realShare), '90%的人看完这篇才真的用对小棕瓶');

  // Glued directly next to Chinese text without spaces
  const glued = '绝绝子必看xhslink.com/o/abcDEF123快去看看';
  assert.equal(cleanXhsAccountInput(glued), 'https://xhslink.com/o/abcDEF123');

  // Full-width prefix & zero-width spaces
  const fullWidth = '好物分享\u200Bｈｔｔｐｓ://ｘｈｓｌｉｎｋ．ｃｏｍ/o/TestCode99';
  assert.equal(cleanXhsAccountInput(fullWidth), 'https://xhslink.com/o/TestCode99');

  // Profile-scoped note link
  const profileNote =
    'https://www.xiaohongshu.com/user/profile/67849ec8000000000801d98c/6a7d5bb7000000002402f316?xsec_token=abc';
  assert.match(cleanXhsAccountInput(profileNote), /6a7d5bb7000000002402f316/);
});

test('v5.7.2 fetchSingleXhsNoteDetail falls back from v4 (403 NO PERMISSION) to v1 and unwraps array payload', async () => {
  const hitPaths = [];
  setShortUrlResolver(async (u) => {
    if (u.includes('4lY7ErSUnRI')) {
      return 'https://www.xiaohongshu.com/discovery/item/6a7d5bb7000000002402f316?xsec_source=app_share';
    }
    return '';
  });
  setXhsDataProvider(async ({ apiPath }) => {
    hitPaths.push(apiPath);
    if (apiPath === '/api/xiaohongshu/get-note-detail/v4') {
      throw new Error('HTTP 403: NO PERMISSION (code 600)');
    }
    if (apiPath === '/api/xiaohongshu/get-note-detail/v1') {
      return [
        {
          comment_list: [],
          user: { userid: '67849ec8000000000801d98c', nickname: '再搞什么原创' },
          note_list: [
            {
              id: '6a7d5bb7000000002402f316',
              title: '90%的人看完这篇才真的用对小棕瓶',
              type: 'normal',
              desc: '#修护精华[话题]# 晚间按压吸收更服帖。',
              liked_count: 1675,
              collected_count: 749,
              comments_count: 168,
              images_list: [
                { url: 'https://img.example.com/1.jpg' },
                { url: 'https://img.example.com/2.jpg' },
                { url: 'https://img.example.com/3.jpg' },
                { url: 'https://img.example.com/4.jpg' },
              ],
              hash_tag: [{ name: '修护精华' }, { name: '雅诗兰黛小棕瓶精华' }],
            },
          ],
        },
      ];
    }
    if (apiPath === '/api/xiaohongshu/get-note-comment/v2') {
      return {
        comments: [
          {
            id: 'cm-1',
            content: '小棕瓶和VC精华液怎么搭配使用',
            like_count: 25,
            user_info: { nickname: '读者A' },
          },
        ],
      };
    }
    return {};
  });

  try {
    const db = { xhsReferenceNoteCache: {} };
    const res = await fetchSingleXhsNoteDetail({
      inputUrl:
        '90%的人看完这篇才真的用对小棕瓶 https://xhslink.com/o/4lY7ErSUnRI 【小红书】里有答案，快去围观~',
      db,
      integrationConfig: { justOneApiToken: 'mock-token' },
    });

    assert.equal(res.ok, true);
    assert.equal(res.note.noteId, '6a7d5bb7000000002402f316');
    assert.equal(res.note.title, '90%的人看完这篇才真的用对小棕瓶');
    assert.equal(res.note.authorNickname, '再搞什么原创');
    assert.equal(res.note.likes, 1675);
    assert.equal(res.note.collected, 749);
    assert.equal(res.note.comments, 168);
    assert.equal(res.note.images.length, 4);
    assert.ok(res.note.tags.includes('修护精华'));
    assert.ok(hitPaths.includes('/api/xiaohongshu/get-note-detail/v4'));
    assert.ok(hitPaths.includes('/api/xiaohongshu/get-note-detail/v1'));
    assert.equal(res.note.contentCompleteness, 'full');
  } finally {
    setShortUrlResolver(null);
    resetXhsDataProvider();
  }
});
