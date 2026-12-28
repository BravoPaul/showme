import './env.mjs';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getHermesServiceToken,
  getNoteMonitorStorePath,
  isProactiveSchedulersEnabled,
  warnIfUsingDefaultSecrets,
} from './env.mjs';
import { createStore } from './store.mjs';
import { verifyAdminToken } from './adminAuth.mjs';
import { serveUploadedFile } from './mediaUpload.mjs';
import { serveExternalXhsCacheMedia } from './services/externalXhsCacheService.mjs';
import { startWecomScheduler } from './wecom.mjs';
import {
  startWecom1v1DailyScheduler,
} from './wecomBotEngine.mjs';
import { releaseStaleFetchingStates, startXhsDailySyncScheduler } from './services/justOneXhsService.mjs';
import { startXhsIncrementalDiffSyncScheduler } from './services/xhsIncrementalSyncService.mjs';
import {
  serveHermesMedia,
  startExternalResultsSyncScheduler,
} from './services/externalResultsSyncService.mjs';
import { createRateLimiter } from './utils/rateLimit.mjs';
import { HttpError, SECURITY_HEADERS, getCorsHeaders, sendJson } from './utils/http.mjs';
import {
  completeAdminLogin,
  handleAdminLoginRoute,
  handleAdminRoutes,
} from './routes/adminRoutes.mjs';
import { handleOpsReviewRoutes } from './routes/opsReviewRoutes.mjs';
import { handleTopicRoutes } from './routes/topicRoutes.mjs';
import { handleExternalSyncRoutes } from './routes/externalSyncRoutes.mjs';
import { handleNoteMonitorRoutes } from './routes/noteMonitorRoutes.mjs';
import { handleAssetLibraryRoutes } from './routes/assetLibraryRoutes.mjs';
import { startNoteMonitorScheduler } from './services/noteMonitorService.mjs';
import { handleMpRoutes } from './routes/mpRoutes.mjs';
import { handleWecomAdminRoutes, handleWecomCallbackRoutes } from './routes/wecomRoutes.mjs';
import { handleLegacyAdminRoutes, handlePublicRoutes } from './routes/legacyRoutes.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DB_PATH = path.join(__dirname, 'data', 'db.json');
const DEFAULT_DIST_DIR = path.resolve(__dirname, '..', 'dist');

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

const HERMES_SERVICE_ROUTE_ALLOWLIST = new Set([
  'GET /api/admin/topics/approved-outbox',
  'GET /api/admin/shared-profiles',
  'POST /api/admin/external-sync/run',
]);

function matchHermesServiceToken(authHeader) {
  const expected = getHermesServiceToken();
  if (!expected || !authHeader || typeof authHeader !== 'string') return false;
  const trimmed = authHeader.trim();
  const provided = trimmed.startsWith('Bearer ') ? trimmed.slice(7).trim() : trimmed;
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getAuthedAdmin(req, db) {
  const decoded = verifyAdminToken(req.headers.authorization || '');
  if (!decoded) return null;
  const user = (db.adminUsers || []).find((u) => u.id === decoded.id);
  return user || null;
}

function serveStaticDist(req, res, pathname, distDir) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname || '/');
  } catch {
    sendJson(res, 400, { error: '非法路径编码' });
    return true;
  }

  let normalizedRel = path.posix
    .normalize(decodedPath)
    .replace(/^(\.\.(\/|\\|$))+/, '')
    .replace(/^\/+/, '');
  if (normalizedRel.startsWith('preview/assets/')) {
    normalizedRel = normalizedRel.slice('preview/'.length);
  }
  const resolvedDist = path.resolve(distDir);
  let filePath = path.resolve(resolvedDist, normalizedRel || 'index.html');
  if (filePath !== resolvedDist && !filePath.startsWith(resolvedDist + path.sep)) {
    sendJson(res, 400, { error: '非法路径' });
    return true;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    if (normalizedRel.startsWith('assets/')) {
      sendJson(res, 404, { error: '静态资源不存在' });
      return true;
    }
    filePath = path.resolve(resolvedDist, 'index.html');
  }

  if (!fs.existsSync(filePath)) {
    sendJson(res, 404, { error: 'Frontend build not found' });
    return true;
  }

  const ext = path.extname(filePath).toLowerCase();
  const isAsset = filePath.includes(`${path.sep}assets${path.sep}`);
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
    'Content-Length': String(stat.size),
    'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    ...SECURITY_HEADERS,
  });

  if (req.method === 'HEAD') {
    res.end();
    return true;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', (err) => {
    console.warn('[static] stream error:', err?.message);
    if (!res.headersSent) {
      sendJson(res, 500, { error: '读取静态资源失败' });
    } else if (!res.writableEnded) {
      res.end();
    }
  });
  stream.pipe(res);
  return true;
}

export function createAppServer({
  dbPath = DEFAULT_DB_PATH,
  distDir = DEFAULT_DIST_DIR,
  startSchedulers = true,
} = {}) {
  warnIfUsingDefaultSecrets();
  const store = createStore(dbPath);
  store.load();
  if (releaseStaleFetchingStates(store.getDb(), 0) > 0) {
    store.save();
  }

  const loginLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxAttempts: 10 });
  const mpAuthLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxAttempts: 15 });
  const monitorStorePath = getNoteMonitorStorePath(dbPath);

  async function bootstrapDailyDualTrackData() {
    // Pure engineering mode: no auto-generated AI tasks or drafts on startup.
    return false;
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { ...SECURITY_HEADERS, ...getCorsHeaders() });
        res.end();
        return;
      }

      let parsedUrl;
      try {
        parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      } catch {
        sendJson(res, 400, { error: 'Invalid request URL' });
        return;
      }
      const pathname = parsedUrl.pathname;

      if (
        (req.method === 'GET' || req.method === 'HEAD') &&
        pathname.startsWith('/uploads/') &&
        serveUploadedFile(req, res, pathname)
      ) {
        return;
      }

      const rawPathOnly = String(req.url || '').split('?')[0];
      if (rawPathOnly.startsWith('/xhs-cache-media/') && rawPathOnly.includes('..')) {
        sendJson(res, 404, { error: 'File not found' });
        return;
      }

      if (
        rawPathOnly.startsWith('/hermes-media/') &&
        (rawPathOnly.includes('..') || rawPathOnly.toLowerCase().includes('%2e%2e'))
      ) {
        sendJson(res, 400, { error: '非法路径' });
        return;
      }

      if (
        (req.method === 'GET' || req.method === 'HEAD') &&
        pathname.startsWith('/xhs-cache-media/') &&
        serveExternalXhsCacheMedia(req, res, pathname)
      ) {
        return;
      }

      if (
        (req.method === 'GET' || req.method === 'HEAD') &&
        pathname.startsWith('/hermes-media/') &&
        serveHermesMedia(req, res, pathname)
      ) {
        return;
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        const db = store.getDb();
        sendJson(res, 200, {
          ok: true,
          status: 'ok',
          env: String(process.env.SHOWME_ENV || 'production').trim() || 'production',
          schemaVersion: db.schemaVersion,
          time: new Date().toISOString(),
        });
        return;
      }

      const loginAttempt = await handleAdminLoginRoute({ req, res, pathname, loginLimiter });
      if (loginAttempt === true) return;
      if (loginAttempt && typeof loginAttempt === 'object') {
        await completeAdminLogin({
          res,
          db: store.getDb(),
          credentials: loginAttempt,
          loginLimiter,
        });
        return;
      }

      if (await handlePublicRoutes({ req, res, pathname, store })) return;
      if (await handleWecomCallbackRoutes({ req, res, pathname, parsedUrl, store })) return;
      if (await handleMpRoutes({ req, res, pathname, parsedUrl, store, mpAuthLimiter })) return;

      if (pathname.startsWith('/api/')) {
        let currentAdmin = null;
        if (matchHermesServiceToken(req.headers.authorization || '')) {
          const routeKey = `${req.method} ${pathname}`;
          if (!HERMES_SERVICE_ROUTE_ALLOWLIST.has(routeKey)) {
            sendJson(res, 403, { error: 'Hermes 服务令牌无权访问该接口' });
            return;
          }
          currentAdmin = {
            id: 'svc-hermes-daemon',
            username: 'hermes-daemon',
            displayName: 'Hermes Daemon',
            role: 'super_admin',
            canOperateWorkspace: true,
            allowedOrgIds: [],
            isServiceToken: true,
          };
        } else {
          currentAdmin = getAuthedAdmin(req, store.getDb());
          if (!currentAdmin) {
            sendJson(res, 401, { error: '运营登录已失效，请重新登录' });
            return;
          }
        }
        if (await handleExternalSyncRoutes({ req, res, pathname, parsedUrl, store, currentAdmin })) return;
        if (await handleNoteMonitorRoutes({ req, res, pathname, parsedUrl, store, currentAdmin, monitorStorePath })) return;
        if (await handleAssetLibraryRoutes({ req, res, pathname, parsedUrl, store, currentAdmin })) return;
        if (await handleOpsReviewRoutes({ req, res, pathname, store, currentAdmin })) return;
        if (await handleTopicRoutes({ req, res, pathname, parsedUrl, store, currentAdmin })) return;
        if (await handleAdminRoutes({ req, res, pathname, parsedUrl, store, currentAdmin })) return;
        if (await handleWecomAdminRoutes({ req, res, pathname, store, currentAdmin })) return;
        if (await handleLegacyAdminRoutes({ req, res, pathname, store })) return;
        sendJson(res, 404, { error: 'API route not found' });
        return;
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        serveStaticDist(req, res, pathname, distDir);
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message });
        return;
      }
      console.error('[Server Error]', err);
      sendJson(res, 500, { error: err?.message || 'Internal server error' });
    }
  });

  server.headersTimeout = 30_000;
  server.requestTimeout = 175_000;
  server.keepAliveTimeout = 65_000;

  const timers = [];
  if (startSchedulers) {
    timers.push(startExternalResultsSyncScheduler(() => store.getDb(), () => store.save()));
    if (isProactiveSchedulersEnabled()) {
      timers.push(startWecomScheduler(() => store.getDb(), () => store.save()));
      timers.push(startWecom1v1DailyScheduler(() => store.getDb(), () => store.save()));
      timers.push(startXhsDailySyncScheduler(() => store.getDb(), () => store.save()));
      timers.push(startXhsIncrementalDiffSyncScheduler(() => store.getDb(), () => store.save()));
      timers.push(startNoteMonitorScheduler(() => store.getDb(), () => store.save(), { storePath: monitorStorePath }));
    }
  }

  async function close() {
    for (const timer of timers) {
      if (timer && typeof timer.close === 'function') {
        timer.close();
      } else {
        clearInterval(timer);
      }
    }
    timers.length = 0;
    await new Promise((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }

  return { server, store, bootstrapDailyDualTrackData, close };
}

const isTestRunner =
  process.env.NODE_ENV === 'test' ||
  process.execArgv.includes('--test') ||
  process.argv.some((a) => String(a).includes('.test.'));
const isPm2Managed =
  Boolean(process.env.pm_id !== undefined && process.env.pm_exec_path) &&
  path.resolve(process.env.pm_exec_path) === __filename;
const isMainEntry =
  !isTestRunner &&
  (isPm2Managed ||
    (Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename));

if (isMainEntry) {
  const PORT = Number(process.env.API_PORT || process.env.PORT || 3001);
  const HOST = process.env.HOST || '127.0.0.1';
  const app = createAppServer({ startSchedulers: true });

  app
    .bootstrapDailyDualTrackData()
    .catch((err) => {
      console.error('[Bootstrap Error]', err);
    })
    .finally(() => {
      app.server.listen(PORT, HOST, () => {
        console.log(`ShowMe API & Web Server running at http://${HOST}:${PORT}`);
      });
    });

  const shutdown = (signal) => {
    console.log(`[Server] Received ${signal}, closing gracefully...`);
    app
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}
