import { createDefaultWecomAppConfig } from '../seedData.mjs';
import {
  decryptWecomPayload,
  generateWecomCredentials,
  parseWecomXml,
  verifyWecomSignature,
} from '../wecomCrypto.mjs';
import {
  sendWecomAppImage,
  sendWecomAppSmartCard,
  sendWecomAppText,
  testWecomAppConnection,
} from '../wecomAppClient.mjs';
import { handleMultipartUpload } from '../mediaUpload.mjs';
import { handleWecom1v1Incoming, push1v1DailyTaskToCreator } from '../wecomBotEngine.mjs';
import { enrichCreatorForAdmin, maskWecomAppConfig } from '../sanitizers.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import { readBody, readRawText, sendJson, sendText } from '../utils/http.mjs';

export async function handleWecomCallbackRoutes({ req, res, pathname, parsedUrl, store }) {
  if (pathname !== '/api/wecom/callback') return false;
  const db = store.getDb();
  const saveDb = () => store.save();

  if (req.method === 'GET') {
    const msgSig = parsedUrl.searchParams.get('msg_signature') || '';
    const timestamp = parsedUrl.searchParams.get('timestamp') || '';
    const nonce = parsedUrl.searchParams.get('nonce') || '';
    const echostr = parsedUrl.searchParams.get('echostr') || '';
    const cfg = db.wecomAppConfig || createDefaultWecomAppConfig();

    if (!cfg.token || !cfg.encodingAESKey) {
      sendText(res, 400, 'WeCom callback token/encodingAESKey not configured');
      return true;
    }

    if (!verifyWecomSignature(cfg.token, timestamp, nonce, echostr, msgSig)) {
      sendText(res, 403, 'Invalid msg_signature');
      return true;
    }

    try {
      const { msg } = decryptWecomPayload(cfg.encodingAESKey, echostr, cfg.corpId || '');
      sendText(res, 200, msg);
      return true;
    } catch (err) {
      sendText(res, 400, `Decrypt failed: ${err?.message}`);
      return true;
    }
  }

  if (req.method === 'POST') {
    const msgSig = parsedUrl.searchParams.get('msg_signature') || '';
    const timestamp = parsedUrl.searchParams.get('timestamp') || '';
    const nonce = parsedUrl.searchParams.get('nonce') || '';
    const cfg = db.wecomAppConfig || createDefaultWecomAppConfig();
    const rawXml = await readRawText(req);
    const outer = parseWecomXml(rawXml);

    if (!outer.Encrypt || !verifyWecomSignature(cfg.token, timestamp, nonce, outer.Encrypt, msgSig)) {
      sendText(res, 403, 'Invalid signature');
      return true;
    }

    let innerMsg;
    try {
      const { msg } = decryptWecomPayload(cfg.encodingAESKey, outer.Encrypt, cfg.corpId || '');
      innerMsg = parseWecomXml(msg);
    } catch (err) {
      sendText(res, 400, `Decrypt error: ${err?.message}`);
      return true;
    }

    sendText(res, 200, 'success');

    setImmediate(async () => {
      try {
        const transport = {
          sendText: async (toUser, text) => {
            const r = await sendWecomAppText(db.wecomAppConfig, toUser, text);
            if (!r.ok) console.warn('[WeCom 1v1 sendText failed]', r.error);
          },
          sendSmartCard: async (toUser, cardPayload) => {
            const r = await sendWecomAppSmartCard(db.wecomAppConfig, toUser, cardPayload);
            if (!r.ok) console.warn('[WeCom 1v1 sendSmartCard failed]', r.error);
            return r;
          },
          sendImage: async (toUser, filePath) => {
            const r = await sendWecomAppImage(db.wecomAppConfig, toUser, filePath);
            if (!r.ok) console.warn('[WeCom 1v1 sendImage failed]', r.error);
          },
        };
        await handleWecom1v1Incoming({
          msg: innerMsg,
          db,
          saveDb,
          transport,
        });
      } catch (err) {
        console.error('[WeCom 1v1 async handler error]', err);
      }
    });
    return true;
  }

  return false;
}

export async function handleWecomAdminRoutes({ req, res, pathname, store, currentAdmin }) {
  const db = store.getDb();
  const saveDb = () => store.save();

  if (req.method === 'POST' && pathname === '/api/wecom/app/generate-keys') {
    if (currentAdmin?.role !== 'super_admin') {
      sendJson(res, 403, { error: '仅主管理员可重置企微回调密钥' });
      return true;
    }
    const creds = generateWecomCredentials();
    db.wecomAppConfig = {
      ...createDefaultWecomAppConfig(),
      ...(db.wecomAppConfig || {}),
      token: creds.token,
      encodingAESKey: creds.encodingAESKey,
    };
    saveDb();
    sendJson(res, 200, { wecomAppConfig: maskWecomAppConfig(db.wecomAppConfig) });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/wecom/app/upload-qr') {
    if (currentAdmin?.role !== 'super_admin') {
      sendJson(res, 403, { error: '仅主管理员可上传企微微信插件二维码' });
      return true;
    }
    const uploaded = await handleMultipartUpload(req, 'qrcodes');
    db.wecomAppConfig = {
      ...createDefaultWecomAppConfig(),
      ...(db.wecomAppConfig || {}),
      pluginQrUrl: uploaded.url,
      contactQrUrl: uploaded.url,
    };
    saveDb();
    sendJson(res, 200, {
      url: uploaded.url,
      wecomAppConfig: maskWecomAppConfig(db.wecomAppConfig),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/wecom/app/test-connection') {
    const result = await testWecomAppConnection(db.wecomAppConfig);
    sendJson(res, 200, result);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/wecom/app/simulate') {
    const body = await readBody(req);
    let wecomUserId = String(body.wecomUserId || '').trim();
    if (!wecomUserId && body.creatorId) {
      const c = db.creators.find((x) => x.id === body.creatorId);
      if (c) {
        if (!c.wecomUserId) {
          c.wecomUserId = `sim_${c.id}`;
          db.wecomBindings = db.wecomBindings || {};
          db.wecomBindings[c.wecomUserId] = c.id;
          saveDb();
        }
        wecomUserId = c.wecomUserId;
      }
    }
    if (!wecomUserId) wecomUserId = 'linxiaoman';

    const replies = [];
    const alsoSendReal = Boolean(
      body.alsoSendRealWecom && db.wecomAppConfig?.corpId && db.wecomAppConfig?.secret
    );
    const nowLabel = getBeijingNow().label;
    const transport = {
      sendText: async (toUser, text) => {
        replies.push({ type: 'text', content: text, time: nowLabel });
        if (alsoSendReal) {
          await sendWecomAppText(db.wecomAppConfig, toUser, text);
        }
      },
      sendImage: async (toUser, filePath, publicUrl) => {
        replies.push({ type: 'image', imageUrl: publicUrl, time: nowLabel });
        if (alsoSendReal && filePath) {
          await sendWecomAppImage(db.wecomAppConfig, toUser, filePath);
        }
      },
    };

    const simMsg = {
      FromUserName: wecomUserId,
      MsgType: body.msgType || 'text',
      Content: body.content || '',
      simulatedImageUrl: body.imageUrl || '',
      MsgId: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    };

    const outcome = await handleWecom1v1Incoming({
      msg: simMsg,
      db,
      saveDb,
      transport,
    });

    sendJson(res, 200, {
      ok: true,
      wecomUserId,
      replies,
      creator: outcome.creator ? enrichCreatorForAdmin(outcome.creator, db) : null,
      task: outcome.task || null,
      creators: db.creators.map((c) => enrichCreatorForAdmin(c, db)),
      tasks: db.tasks,
      organizations: db.organizations,
    });
    return true;
  }

  const pushMemberMatch = /^\/api\/wecom\/app\/push-member\/([^/]+)$/.exec(pathname);
  if (req.method === 'POST' && pushMemberMatch) {
    const creator = db.creators.find((c) => c.id === pushMemberMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该成员' });
      return true;
    }
    const result = await push1v1DailyTaskToCreator(creator, db, saveDb);
    sendJson(res, 200, result);
    return true;
  }

  return false;
}
