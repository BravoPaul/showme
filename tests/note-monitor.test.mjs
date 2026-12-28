import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { getNoteMonitorStorePath } from '../server/env.mjs';
import {
  resetHuitunTransport,
  resetShortUrlResolverForMonitor,
  searchAnchorExact,
  setHuitunTransport,
  setShortUrlResolverForMonitor,
} from '../server/services/huitunClientService.mjs';
import {
  MONITOR_MILESTONES,
  buildMonitorExport,
  loadMonitorStore,
  parseBeijingTimestampToIso,
  runNoteMonitorPoll,
} from '../server/services/noteMonitorService.mjs';

function makeTmpEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-note-monitor-'));
  const dbPath = path.join(dir, 'db.json');
  const storePath = getNoteMonitorStorePath(dbPath);
  const seedDb = {
    schemaVersion: 6,
    organizations: [
      { id: 'org-a', name: 'Org A' },
      { id: 'org-b', name: 'Org B' },
    ],
    adminUsers: [
      { id: 'admin-super', username: 'super', role: 'super_admin', displayName: 'Super', allowedOrgIds: [] },
      { id: 'admin-b', username: 'orgb', role: 'operator', displayName: 'OrgBAdmin', allowedOrgIds: ['org-b'] },
    ],
    creators: [
      {
        id: 'c-dup-linlin',
        name: '林林',
        orgId: 'org-a',
        accountType: 'human',
        xhsAccountId: '49678904856',
        xhsDiagnosis: { xhsUserId: '6878ecba000000000d03f692' },
      },
      {
        id: 'c-manman',
        name: '成分党馒馒子',
        orgId: 'org-a',
        accountType: 'human',
        xhsAccountId: '49678904856',
        xhsDiagnosis: { xhsUserId: '6878ecba000000000d03f692' },
      },
      {
        id: 'c-jing',
        name: '静静',
        orgId: 'org-a',
        accountType: 'human',
        xhsAccountId: 'https://xhslink.com/o/shortJing',
      },
      {
        id: 'c-orgb',
        name: '机构B博主',
        orgId: 'org-b',
        accountType: 'human',
        xhsAccountId: 'orgb_red_001',
      },
    ],
    contentTopics: [
      {
        id: 'fuxi-FX-20261226-B01-01',
        externalTopicId: 'FX-20261226-B01-01',
        orgId: 'org-a',
        creatorId: 'c-manman',
        trackId: 'ingredient_nerd',
        fuxiData: {
          topicId: 'FX-20261226-B01-01',
          trackId: 'ingredient_nerd',
          mixBucket: '干货拆解',
          primarySkuName: '壬二酸凝胶',
          rawBriefV3: {
            production: { track_id: 'ingredient_nerd', template_code: 'TPL-ACID-01' },
            topic_and_hook: { content_archetype: 'myth_bust_correction', mix_bucket: '干货拆解' },
          },
        },
      },
    ],
    xhsPosts: [
      {
        id: 'post-ready-1',
        sourceType: 'hermes_outbox',
        orgId: 'org-a',
        creatorId: 'c-manman',
        dateStr: '2026-12-27',
        title: '严肃拆解红黑痘印怎么消，别再乱叠酸',
        publishStatus: 'ready',
        confirmedAt: '2026-12-27 10:00',
        topicId: 'fuxi-FX-20261226-B01-01',
        externalTopicId: 'FX-20261226-B01-01',
        hermesMeta: {
          noteId: 'HM-20261227V6-B01-01A',
          batchId: 'BATCH-20261227-V6',
          topicId: 'FX-20261226-B01-01',
          bloggerId: 'c-manman',
          bloggerName: '成分党馒馒子',
          visualTemplate: 'skincare-compare-v2',
          subVariant: 'clean-lab-a',
          styleLabel: '理性科普A',
          benchmarkNickname: '成分老张',
          coverVisualType: 'dual_product_cutout',
          slideBand: '4-6',
          hookType: 'pain_point',
        },
      },
      {
        id: 'post-manual-bind',
        sourceType: 'hermes_outbox',
        orgId: 'org-a',
        creatorId: 'c-manman',
        dateStr: '2026-12-26',
        title: '冬季面霜保姆级避坑指南',
        publishStatus: 'ready',
        confirmedAt: '2026-12-26 10:00',
        topicId: 'fuxi-FX-20261226-B01-01',
        externalTopicId: 'FX-20261226-B01-01',
        hermesMeta: {
          noteId: 'HM-MANUAL-002',
          batchId: 'BATCH-20261226-V1',
          topicId: 'FX-20261226-B01-01',
          bloggerId: 'c-manman',
          bloggerName: '成分党馒馒子',
          visualTemplate: 'list-card-v1',
          styleLabel: '清单风',
        },
      },
    ],
  };
  fs.writeFileSync(dbPath, JSON.stringify(seedDb, null, 2), 'utf8');
  return {
    dir,
    dbPath,
    storePath,
    cleanup() {
      resetHuitunTransport();
      resetShortUrlResolverForMonitor();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('searchAnchorExact rejects fuzzy nickname collision (静静 vs 静静香)', async () => {
  setHuitunTransport(async (apiPath) => {
    assert.equal(apiPath, '/anchor/v2/search');
    return {
      list: [
        { anchorId: '97803014', nick: '静静香', redId: 'HJJ949418', fans: 1509043 },
        { anchorId: '1185019759', nick: '静静家的小活宝', redId: '1147337869', fans: 162575 },
      ],
    };
  });
  try {
    const miss = await searchAnchorExact({ nick: '静静' });
    assert.equal(miss, null);

    const hitByRed = await searchAnchorExact({ redId: 'HJJ949418', nick: '静静' });
    assert.equal(hitByRed?.anchorId, '97803014');

    const missWrongRed = await searchAnchorExact({ redId: 'NO_SUCH_RED', nick: '静静香' });
    assert.equal(missWrongRed, null);
  } finally {
    resetHuitunTransport();
  }
});

test('dual-track poll deduplicates shared anchor, auto-links ready post, tracks 8 milestones, archives 30d & detects delete', async () => {
  const env = makeTmpEnv();
  try {
    const app = createAppServer({ dbPath: env.dbPath, startSchedulers: false });
    const db = app.store.getDb();
    let anchorNotesCalls = 0;
    let commentCalls = 0;

    setShortUrlResolverForMonitor(async (url) => {
      if (url.includes('shortJing')) {
        return {
          finalUrl: 'https://www.xiaohongshu.com/user/profile/69a9734f00000000330383bc',
          xhsUserId: '69a9734f00000000330383bc',
        };
      }
      return { finalUrl: '' };
    });

    const dynamicState = {
      ht1Likes: 8,
      ht1Saves: 10,
      ht1Comments: 2,
      ht1Shares: 2,
      ht1Read: 294,
      ht1UpdateTime: '2026-12-28 00:00:00', // stale at T+6h
      htOrgDeleted: 0,
    };

    setHuitunTransport(async (apiPath, params) => {
      if (apiPath === '/anchor/detail') {
        if (params.anchorId === '6878ecba000000000d03f692') {
          return { anchorId: params.anchorId, nick: '成分党馒馒子', redId: '49678904856', fansCount: 1902, likeCount: 7215, totalNoteCount: 20 };
        }
        if (params.anchorId === '69a9734f00000000330383bc') {
          return { anchorId: params.anchorId, nick: 'dustside', redId: 'dust01', fansCount: 5, likeCount: 0, totalNoteCount: 2 };
        }
        return null;
      }
      if (apiPath === '/anchor/v2/search') {
        if (params.keyword === 'orgb_red_001') {
          return { list: [{ anchorId: 'orgb-aid', nick: '机构B博主', redId: 'orgb_red_001', fans: 500 }] };
        }
        return { list: [] };
      }
      if (apiPath === '/anchor/detail/notesV2') {
        if (params.anchorId === '6878ecba000000000d03f692') {
          anchorNotesCalls += 1;
          return {
            list: [
              {
                noteId: '13321514041',
                title: '严肃拆解红黑痘印怎么消，别再乱叠酸',
                postTime: '2026-12-27 22:22:00',
                updateTime: dynamicState.ht1UpdateTime,
                likeCount: dynamicState.ht1Likes,
                collectedCount: dynamicState.ht1Saves,
                commentsCount: dynamicState.ht1Comments,
                sharedCount: dynamicState.ht1Shares,
                read: dynamicState.ht1Read,
                isDeleted: 0,
              },
              {
                noteId: '13283032629',
                title: '完全自发聊眼霜怎么选',
                postTime: '2026-12-22 16:00:00',
                updateTime: '2026-12-28 05:00:00',
                likeCount: 20,
                collectedCount: 10,
                commentsCount: 1,
                sharedCount: 3,
                read: 410,
                isDeleted: dynamicState.htOrgDeleted,
              },
            ],
          };
        }
        return { list: [] };
      }
      if (apiPath === '/note/detail') {
        return {
          noteId: params.noteId,
          noteLink: `https://www.xiaohongshu.com/discovery/item/${params.noteId === '13321514041' ? '6b311f08000000001201f2de' : '6b311f08000000001201f2df'}`,
        };
      }
      if (apiPath === '/note/detail/commentHotWords') {
        commentCalls += 1;
        return { wordCounter: { 壬二酸: 5, 泛红: 3 } };
      }
      if (apiPath === '/note/detail/comment/emotion') {
        return { 正面: 0.7, 中性: 0.3 };
      }
      return null;
    });

    // T+6h poll with stale Huitun updateTime (00:00 < 22:22 + 3h = 01:22)
    const t6h = new Date(Date.parse(parseBeijingTimestampToIso('2026-12-28 04:30:00')));
    const res1 = await runNoteMonitorPoll(db, () => app.store.save(), {
      storePath: env.storePath,
      bootstrapBaseline: true,
      now: t6h,
    });
    assert.equal(res1.ok, true);
    // Shared UID between 林林 and 成分党馒馒子 must be fetched ONCE!
    assert.equal(anchorNotesCalls, 1);
    assert.equal(res1.summary.anchorsPolled, 3); // 1 shared anchor + 静静 + orgb (no extra call for duplicate 林林)

    const post1 = db.xhsPosts.find((p) => p.id === 'post-ready-1');
    assert.equal(post1.publishStatus, 'monitored_published');
    assert.equal(post1.verifiedBy, 'huitun_auto');
    assert.match(post1.publishedNoteUrl, /6b311f08000000001201f2de/);

    let st = loadMonitorStore(env.storePath);
    const n1 = st.trackedNotes['ht:13321514041'];
    assert.equal(n1.sourceKind, 'pipeline');
    assert.equal(n1.creatorId, 'c-manman'); // Owned by 成分党馒馒子, NOT duplicate 林林!
    assert.equal(n1.attribution.topicId, 'FX-20261226-B01-01');
    assert.equal(n1.attribution.hermesNoteId, 'HM-20261227V6-B01-01A');
    assert.equal(n1.milestones['T+6h'].freshness, 'pending_huitun_refresh');
    assert.equal(n1.manualMetrics.exposure, null);
    assert.equal(st.creatorBaselines['c-manman'].medianLikes30d, 14); // median([8, 20])

    // T+8h poll with fresh Huitun updateTime upgrades T+6h slot!
    dynamicState.ht1Likes = 15;
    dynamicState.ht1UpdateTime = '2026-12-28 05:30:00';
    const t8h = new Date(Date.parse(parseBeijingTimestampToIso('2026-12-28 06:30:00')));
    await runNoteMonitorPoll(db, () => app.store.save(), { storePath: env.storePath, now: t8h });
    st = loadMonitorStore(env.storePath);
    assert.equal(st.trackedNotes['ht:13321514041'].milestones['T+6h'].freshness, 'fresh');
    assert.equal(st.trackedNotes['ht:13321514041'].milestones['T+6h'].likes, 15);

    // T+25h poll freezes T+24h and fetches comment insights once
    dynamicState.ht1Likes = 42;
    dynamicState.ht1UpdateTime = '2026-12-28 22:00:00';
    dynamicState.htOrgDeleted = 1;
    const t25h = new Date(Date.parse(parseBeijingTimestampToIso('2026-12-28 23:30:00')));
    await runNoteMonitorPoll(db, () => app.store.save(), { storePath: env.storePath, now: t25h });
    st = loadMonitorStore(env.storePath);
    assert.equal(st.trackedNotes['ht:13321514041'].milestones['T+24h'].freshness, 'fresh');
    assert.equal(st.trackedNotes['ht:13321514041'].commentInsights.hotWords.length, 2);
    assert.equal(st.trackedNotes['ht:13283032629'].trackingStatus, 'deleted');
    const prevCommentCalls = commentCalls;

    // T+31d poll freezes T+7d/T+14d/T+30d and archives the note
    dynamicState.ht1Likes = 120;
    dynamicState.ht1UpdateTime = '2027-01-27 20:00:00';
    const t31d = new Date(Date.parse(parseBeijingTimestampToIso('2027-01-27 23:30:00')));
    await runNoteMonitorPoll(db, () => app.store.save(), { storePath: env.storePath, now: t31d });
    st = loadMonitorStore(env.storePath);
    const finalNote = st.trackedNotes['ht:13321514041'];
    assert.equal(finalNote.milestones['T+7d'].likes, 120);
    assert.equal(finalNote.milestones['T+30d'].likes, 120);
    assert.equal(finalNote.trackingStatus, 'archived_30d');
    assert.ok(commentCalls > prevCommentCalls);
    assert.equal(MONITOR_MILESTONES.length, 8);
  } finally {
    env.cleanup();
  }
});

test('HTTP routes: auth/org scoping, optional manual metrics (null safety), manual bind, 3 exports & 401 circuit breaker', async () => {
  const env = makeTmpEnv();
  const app = createAppServer({ dbPath: env.dbPath, startSchedulers: false });
  try {
    setHuitunTransport(async (apiPath, params) => {
      if (apiPath === '/anchor/detail') {
        return { anchorId: params.anchorId, nick: '成分党馒馒子', redId: '49678904856', fansCount: 1900, likeCount: 7000, totalNoteCount: 15 };
      }
      if (apiPath === '/anchor/detail/notesV2') {
        if (params.anchorId === '6878ecba000000000d03f692') {
          return {
            list: [
              {
                noteId: '13321514041',
                title: '严肃拆解红黑痘印怎么消，别再乱叠酸',
                postTime: '2026-12-27 10:00:00',
                updateTime: '2026-12-28 10:00:00',
                likeCount: 10,
                collectedCount: 12,
                commentsCount: 2,
                sharedCount: 1,
                read: 300,
                isDeleted: 0,
              },
              {
                noteId: '13300000001',
                title: '博主改了标题的冬日护肤心得',
                postTime: '2026-12-26 10:00:00',
                updateTime: '2026-12-28 10:00:00',
                likeCount: 18,
                collectedCount: 9,
                commentsCount: 3,
                sharedCount: 0,
                read: 500,
                isDeleted: 0,
              },
            ],
          };
        }
        return { list: [] };
      }
      if (apiPath === '/anchor/v2/search') return { list: [] };
      if (apiPath === '/note/detail') {
        return { noteId: params.noteId, noteLink: `https://www.xiaohongshu.com/discovery/item/6b311f08000000001201${params.noteId.slice(-4)}` };
      }
      return null;
    });

    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const port = app.server.address().port;
    const base = `http://127.0.0.1:${port}`;
    const superToken = signAdminToken({ id: 'admin-super', username: 'super', role: 'super_admin' });
    const orgBToken = signAdminToken({ id: 'admin-b', username: 'orgb', role: 'operator' });

    // Unauthenticated -> 401
    const unauth = await fetch(`${base}/api/admin/note-monitor/overview`);
    assert.equal(unauth.status, 401);

    // Trigger poll
    const pollRes = await fetch(`${base}/api/admin/note-monitor/poll`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ creatorId: 'c-manman' }),
    });
    assert.equal(pollRes.status, 200);
    const pollJson = await pollRes.json();
    assert.equal(pollJson.ok, true);
    assert.equal(pollJson.overview.kpi.pipelineCount, 1);
    assert.equal(pollJson.overview.kpi.organicCount, 1);

    // Org B cannot see Org A's notes -> 403 on detail, 0 in overview
    const orgBOverview = await (
      await fetch(`${base}/api/admin/note-monitor/overview`, {
        headers: { Authorization: `Bearer ${orgBToken}` },
      })
    ).json();
    assert.equal(orgBOverview.notes.length, 0);
    const orgBDetail = await fetch(`${base}/api/admin/note-monitor/notes/ht%3A13321514041`, {
      headers: { Authorization: `Bearer ${orgBToken}` },
    });
    assert.equal(orgBDetail.status, 403);

    // Export BEFORE manual exposure -> reads_7d === null, exposure === null, exposureSource === 'missing'
    const fuxiExpRes = await fetch(
      `${base}/api/admin/note-monitor/export?format=fuxi_jsonl&milestone=latest&onlyUnexported=1&markExported=1`,
      { headers: { Authorization: `Bearer ${superToken}` } }
    );
    assert.equal(fuxiExpRes.status, 200);
    const fuxiLines = (await fuxiExpRes.text()).trim().split('\n').filter(Boolean);
    assert.equal(fuxiLines.length, 1);
    const fuxiObj = JSON.parse(fuxiLines[0]);
    assert.equal(fuxiObj.feedback_type, 'performance_metric');
    assert.equal(fuxiObj.topic_id, 'FX-20261226-B01-01');
    assert.equal(fuxiObj.metrics.reads_7d, null);
    assert.equal(fuxiObj.metrics.estimated_reads_7d, 300);

    // Second export with onlyUnexported=1 -> 0 lines (idempotent!)
    const fuxiExp2 = await fetch(
      `${base}/api/admin/note-monitor/export?format=fuxi_jsonl&milestone=latest&onlyUnexported=1`,
      { headers: { Authorization: `Bearer ${superToken}` } }
    );
    assert.equal(fuxiExp2.headers.get('X-ShowMe-Export-Count'), '0');

    // Fill manual exposure & CTR -> Hermes JSONL reflects exposureSource === 'manual'
    const patchRes = await fetch(`${base}/api/admin/note-monitor/notes/ht%3A13321514041/manual-metrics`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ exposure: '1200', ctr: '11.5', fansGained: '8', note: '主图不错' }),
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.note.manualMetrics.exposure, 1200);
    assert.equal(patched.note.manualMetrics.ctr, 11.5);
    assert.equal(app.store.getDb().xhsPosts.find((p) => p.id === 'post-ready-1').monitorSummary.manualExposure, 1200);

    const hermesRes = await fetch(
      `${base}/api/admin/note-monitor/export?format=hermes_jsonl&milestone=latest`,
      { headers: { Authorization: `Bearer ${superToken}` } }
    );
    const hermesObj = JSON.parse((await hermesRes.text()).trim());
    assert.equal(hermesObj.noteId, 'HM-20261227V6-B01-01A');
    assert.equal(hermesObj.exposure, 1200);
    assert.equal(hermesObj.exposureSource, 'manual');

    // Clear manual exposure -> strictly null (NOT 0!)
    const clearRes = await fetch(`${base}/api/admin/note-monitor/notes/ht%3A13321514041/manual-metrics`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ exposure: '', ctr: null }),
    });
    const cleared = await clearRes.json();
    assert.equal(cleared.note.manualMetrics.exposure, null);
    assert.equal(cleared.note.manualMetrics.ctr, null);

    // Manual bind organic note to ShowMe post
    const linkRes = await fetch(`${base}/api/admin/note-monitor/notes/ht%3A13300000001/link-post`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ xhsPostId: 'post-manual-bind' }),
    });
    assert.equal(linkRes.status, 200);
    const linked = await linkRes.json();
    assert.equal(linked.note.sourceKind, 'pipeline');
    assert.equal(linked.note.matchedBy, 'manual_link');
    assert.equal(linked.note.attribution.hermesNoteId, 'HM-MANUAL-002');

    // CSV export check (UTF-8 BOM + milestone columns)
    const csvRes = await fetch(`${base}/api/admin/note-monitor/export?format=csv&milestone=latest`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('T+6h_likes'));
    assert.ok(csvText.includes('T+30d_likes'));
    assert.equal(csvRes.headers.get('X-ShowMe-Export-Count'), '2');

    // Direct buildMonitorExport sanity
    const expDirect = buildMonitorExport({
      storePath: env.storePath,
      canSeeOrg: () => true,
      format: 'hermes_jsonl',
      milestone: 'latest',
    });
    assert.equal(expDirect.count, 2);

    // Huitun 401 circuit breaker
    let callsAfterAuthFail = 0;
    setHuitunTransport(async () => {
      callsAfterAuthFail += 1;
      return { __huitunAuthError: true, status: 401, message: '登录失效' };
    });
    const authFailRes = await fetch(`${base}/api/admin/note-monitor/poll`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(authFailRes.status, 401);
    const authFailJson = await authFailRes.json();
    assert.equal(authFailJson.authExpired, true);
    assert.equal(authFailJson.overview.huitunHealth.status, 'auth_expired');
    assert.equal(callsAfterAuthFail, 1); // Fast abort!
  } finally {
    await app.close();
    env.cleanup();
  }
});
