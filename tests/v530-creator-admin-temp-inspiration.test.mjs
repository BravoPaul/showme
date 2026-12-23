import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import {
  resetXhsDataProvider,
  setXhsDataProvider,
} from '../server/services/justOneXhsService.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v530-'));
  const dbPath = path.join(tmpDir, 'db.json');

  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const db = app.store.getDb();
  const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin') || db.adminUsers[0];
  const superToken = signAdminToken(superAdmin);

  const req = async (urlPath, opts = {}, token = superToken) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(opts.headers || {}),
      },
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  };

  return {
    baseUrl,
    store: app.store,
    db,
    superAdmin,
    superToken,
    req,
    close: async () => {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('v5.3.0 strict super_admin-only RBAC for /api/admin/users and /api/bootstrap scoping', async () => {
  const srv = await startTempServer();
  try {
    const org = srv.db.organizations[0];
    const mcnMgr = {
      id: 'adm-v530-mgr',
      username: 'mgr_v530',
      displayName: 'MCN双角色主理人',
      role: 'org_manager',
      allowedOrgIds: [org.id],
      canOperateWorkspace: true,
      passwordHash: srv.superAdmin.passwordHash,
      createdAt: '2026-12-23 09:00',
    };
    const operator = {
      id: 'adm-v530-op',
      username: 'op_v530',
      displayName: '普通运营审核员',
      role: 'operator',
      allowedOrgIds: [org.id],
      canOperateWorkspace: true,
      passwordHash: srv.superAdmin.passwordHash,
      createdAt: '2026-12-23 09:00',
    };
    srv.db.adminUsers.push(mcnMgr, operator);
    org.orgType = 'mcn';
    srv.store.save();

    const mgrToken = signAdminToken(mcnMgr);
    const opToken = signAdminToken(operator);

    // 1) Super admin sees all adminUsers and can create/patch/delete
    const superBoot = await srv.req('/api/bootstrap', {}, srv.superToken);
    assert.equal(superBoot.status, 200);
    assert.ok(superBoot.json.adminUsers.length >= 3);

    const created = await srv.req(
      '/api/admin/users',
      {
        method: 'POST',
        body: JSON.stringify({
          username: 'new_op_v530',
          displayName: '新运营',
          password: 'Password123',
          role: 'operator',
          allowedOrgIds: [org.id],
        }),
      },
      srv.superToken
    );
    assert.equal(created.status, 200);
    const createdId = created.json.adminUser.id;

    // 2) MCN dual-role org_manager only sees self in bootstrap & gets 403 on create/patch-other/delete
    const mgrBoot = await srv.req('/api/bootstrap', {}, mgrToken);
    assert.equal(mgrBoot.status, 200);
    assert.deepEqual(
      mgrBoot.json.adminUsers.map((u) => u.id),
      [mcnMgr.id]
    );
    assert.equal(
      (
        await srv.req(
          '/api/admin/users',
          {
            method: 'POST',
            body: JSON.stringify({ username: 'blocked_mgr', password: 'Password123' }),
          },
          mgrToken
        )
      ).status,
      403
    );
    assert.equal(
      (
        await srv.req(
          `/api/admin/users/${createdId}`,
          { method: 'PATCH', body: JSON.stringify({ password: 'Password999' }) },
          mgrToken
        )
      ).status,
      403
    );
    assert.equal(
      (await srv.req(`/api/admin/users/${createdId}`, { method: 'DELETE' }, mgrToken)).status,
      403
    );
    assert.equal(
      (
        await srv.req(
          `/api/admin/users/${mcnMgr.id}`,
          { method: 'PATCH', body: JSON.stringify({ password: 'MyNewPassword1' }) },
          mgrToken
        )
      ).status,
      200
    );

    // 3) Operator only sees self in bootstrap & gets 403 on create/patch-other/delete, 200 on self password
    const opBoot = await srv.req('/api/bootstrap', {}, opToken);
    assert.equal(opBoot.status, 200);
    assert.deepEqual(
      opBoot.json.adminUsers.map((u) => u.id),
      [operator.id]
    );
    assert.equal(
      (
        await srv.req(
          '/api/admin/users',
          {
            method: 'POST',
            body: JSON.stringify({ username: 'blocked_op', password: 'Password123' }),
          },
          opToken
        )
      ).status,
      403
    );
    assert.equal(
      (
        await srv.req(
          `/api/admin/users/${createdId}`,
          { method: 'PATCH', body: JSON.stringify({ password: 'Password999' }) },
          opToken
        )
      ).status,
      403
    );
    assert.equal(
      (await srv.req(`/api/admin/users/${createdId}`, { method: 'DELETE' }, opToken)).status,
      403
    );
    assert.equal(
      (
        await srv.req(
          `/api/admin/users/${operator.id}`,
          { method: 'PATCH', body: JSON.stringify({ password: 'OpNewPassword1' }) },
          opToken
        )
      ).status,
      200
    );

    // 4) Super admin can delete
    assert.equal(
      (await srv.req(`/api/admin/users/${createdId}`, { method: 'DELETE' }, srv.superToken))
        .status,
      200
    );
  } finally {
    await srv.close();
  }
});

test('v5.3.0 on-demand temp keyword search (batch disabled), ai-comprehensive tempReferences & attach-references', async () => {
  const srv = await startTempServer();
  const apiCalls = [];
  try {
    srv.db.llmConfig = {
      ...(srv.db.llmConfig || {}),
      enabled: false,
      geminiApiKey: '',
      apiKey: '',
    };
    // Ensure batch JustOneAPI remains DISABLED (default v5.1+ mode)
    srv.db.integrationConfig = {
      ...(srv.db.integrationConfig || {}),
      justOneBatchEnabled: false,
      justOneApiToken: 'mock-justone-token',
    };
    const org = srv.db.organizations[0];
    const creator = {
      id: 'c-v530-temp',
      name: '小葵护肤笔记',
      avatarText: '葵',
      avatarBg: '#E11D48',
      roleTitle: '护肤博主',
      accountType: 'org_member',
      ownershipType: 'employee_personal',
      entryType: 'org',
      orgId: org.id,
      orgName: org.orgName,
      niche: '油痘肌护肤/精简修护',
      xhsAccountId: 'zero_note_fixture_v530',
      xhsHandle: '@小葵护肤笔记',
      hasXhsAccount: true,
      onboardingStatus: 'active',
      monitorKeywords: ['油痘肌'],
      benchmarkAccounts: [{ id: 'bm-v530', nickname: '原长期对标', rawInput: 'orig_bm' }],
    };
    srv.db.creators.push(creator);
    srv.store.save();

    const poolCountBefore = (srv.db.externalViralPool || []).length;

    setXhsDataProvider(async ({ apiPath, params }) => {
      apiCalls.push({ apiPath, params });
      if (apiPath.includes('search-note')) {
        return {
          items: [
            {
              id: 'temp_note_v530_1',
              model_type: 'note',
              note_card: {
                note_id: 'temp_note_v530_1',
                type: 'video',
                display_title: '早八修护霜30秒速测',
                user: { nickname: '实测君A' },
                interact_info: { liked_count: '2345', collected_count: '890', comment_count: '42' },
                desc: '不用叠加太多层，干敏皮早八直接薄涂稳住起皮。',
              },
            },
            {
              id: 'temp_note_v530_2',
              model_type: 'note',
              note_card: {
                note_id: 'temp_note_v530_2',
                type: 'normal',
                display_title: '秋冬面霜红黑榜合集',
                user: { nickname: '测评酱B' },
                interact_info: { liked_count: '1200', collected_count: '540', comment_count: '20' },
                desc: '按肤质分档对比5款秋冬面霜，省流看这一张就够。',
              },
            },
          ],
          has_more: false,
        };
      }
      return { items: [] };
    });

    // 1) Temp keyword search works even though justOneBatchEnabled === false
    const searchRes = await srv.req('/api/admin/topics/temp-keyword-search', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: creator.id,
        keyword: '独一无二临时词v530',
        noteTypeFilter: 'all',
        maxItems: 10,
      }),
    });
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.json.ok, true);
    assert.ok(apiCalls.length >= 1, 'on-demand search should call JustOneAPI provider');
    assert.equal(searchRes.json.items.length, 2);
    assert.equal(searchRes.json.items[0].noteId, 'temp_note_v530_1');
    assert.equal(searchRes.json.items[0].noteType, 'video');
    assert.ok(searchRes.json.items[0].noteUrl.includes('temp_note_v530_1'));

    // Must NOT pollute creator.monitorKeywords or db.externalViralPool
    assert.deepEqual(creator.monitorKeywords, ['油痘肌']);
    assert.equal((srv.db.externalViralPool || []).length, poolCountBefore);

    // 2) ai-comprehensive with tempReferences persists referenceLinks & aligned referenceNoteSnapshot
    const selectedRefs = searchRes.json.items;
    const genRes = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: creator.id,
        isAd: false,
        count: 3,
        tempReferences: selectedRefs,
      }),
    });
    assert.equal(genRes.status, 200);
    assert.ok(genRes.json.created.length >= 1);
    const firstTopic = genRes.json.created[0];
    assert.equal(firstTopic.referenceLinks.length, 2);
    assert.equal(firstTopic.referenceLinks[0].noteId, 'temp_note_v530_1');
    assert.ok(firstTopic.referenceNoteSnapshot, 'snapshot should be populated');
    assert.equal(firstTopic.referenceNoteSnapshot.sourceUrl, selectedRefs[0].noteUrl);
    assert.equal(firstTopic.referenceNoteSnapshot.type, 'video');
    assert.equal(firstTopic.referenceNoteSnapshot.descSnippet, selectedRefs[0].summary);
    // Long-term config untouched
    assert.deepEqual(creator.monitorKeywords, ['油痘肌']);
    assert.equal(creator.benchmarkAccounts.length, 1);

    // 3) attach-references merges & dedups onto an existing topic + fills snapshot when empty
    const existingTopic = {
      id: 'tp-v530-attach',
      orgId: org.id,
      creatorId: creator.id,
      status: 'candidate',
      isAd: false,
      title: '已有待挂载选题',
      summary: '待挂载测试',
      createdAt: '2026-12-23 09:00',
      updatedAt: '2026-12-23 09:00',
    };
    srv.db.contentTopics.unshift(existingTopic);
    srv.store.save();

    const attachRes = await srv.req(`/api/admin/topics/${existingTopic.id}/attach-references`, {
      method: 'POST',
      body: JSON.stringify({ references: [selectedRefs[0], selectedRefs[0], selectedRefs[1]] }),
    });
    assert.equal(attachRes.status, 200);
    assert.equal(attachRes.json.ok, true);
    assert.equal(attachRes.json.topic.referenceLinks.length, 2);
    assert.equal(attachRes.json.topic.referenceNoteSnapshot.sourceUrl, selectedRefs[0].noteUrl);
    assert.equal(attachRes.json.topic.referenceNoteSnapshot.type, 'video');
    assert.equal(attachRes.json.topic.referenceNoteSnapshot.descSnippet, selectedRefs[0].summary);

    // 4) Cross-org isolation returns 403
    const otherAdmin = {
      id: 'adm-v530-other',
      username: 'other_v530',
      displayName: '其他机构运营',
      role: 'operator',
      allowedOrgIds: ['org-nonexistent-v530'],
      canOperateWorkspace: true,
      passwordHash: srv.superAdmin.passwordHash,
    };
    srv.db.adminUsers.push(otherAdmin);
    srv.store.save();
    const otherToken = signAdminToken(otherAdmin);
    assert.equal(
      (
        await srv.req(
          `/api/admin/topics/${existingTopic.id}/attach-references`,
          { method: 'POST', body: JSON.stringify({ references: [selectedRefs[0]] }) },
          otherToken
        )
      ).status,
      403
    );
  } finally {
    resetXhsDataProvider();
    await srv.close();
  }
});
