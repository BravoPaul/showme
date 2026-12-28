import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const DEFAULT_ADMIN_JWT_SECRET = 'showme-admin-secret-2026';
const DEFAULT_MP_JWT_SECRET = 'showme-mp-secret-2026';

export function loadDotEnv(envPath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(envPath)) return false;
  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    const lines = raw.split(/\r?\n/);
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const line = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

      let value = line.slice(eqIdx + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
        (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
      ) {
        const quote = value[0];
        value = value.slice(1, -1);
        if (quote === '"') {
          value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\"/g, '"');
        }
      } else {
        const hashIdx = value.indexOf(' #');
        if (hashIdx !== -1) value = value.slice(0, hashIdx).trim();
      }

      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
    return true;
  } catch (err) {
    console.warn('[env] Failed to load .env:', err?.message);
    return false;
  }
}

loadDotEnv();

let warnedDefaultSecrets = false;

export function warnIfUsingDefaultSecrets() {
  if (warnedDefaultSecrets) return;
  if (process.env.NODE_ENV === 'test' || process.execArgv.includes('--test')) return;
  const adminSecret = getAdminJwtSecret();
  const mpSecret = getMpJwtSecret();
  if (adminSecret === DEFAULT_ADMIN_JWT_SECRET || mpSecret === DEFAULT_MP_JWT_SECRET) {
    warnedDefaultSecrets = true;
    console.warn(
      '[SECURITY WARNING] Using default JWT secret(s) (ADMIN_JWT_SECRET / MP_JWT_SECRET). Set strong random secrets in .env for production!'
    );
  }
}

export function getAdminJwtSecret() {
  const val = String(process.env.ADMIN_JWT_SECRET || '').trim();
  return val || DEFAULT_ADMIN_JWT_SECRET;
}

export function getMpJwtSecret() {
  const val = String(process.env.MP_JWT_SECRET || '').trim();
  return val || DEFAULT_MP_JWT_SECRET;
}

export function getServerPublicIp() {
  return String(process.env.SERVER_PUBLIC_IP || '').trim() || '115.190.215.189';
}

export function getWecomCallbackUrl() {
  return (
    String(process.env.WECOM_CALLBACK_URL || '').trim() ||
    'https://showme.datapartage.com/api/wecom/callback'
  );
}

export function isMpDevAuthAllowed() {
  return String(process.env.MP_ALLOW_DEV_AUTH || '').trim() === '1';
}

export function getCorsOrigin() {
  return String(process.env.CORS_ORIGIN || '').trim() || '*';
}

export function getFuxiOutboxDir() {
  const configured = String(process.env.FUXI_OUTBOX_DIR || '').trim();
  if (configured) return path.resolve(configured);
  const sibling = path.resolve(ROOT_DIR, '..', 'fuxi', 'outbox');
  if (fs.existsSync(sibling)) return sibling;
  return path.join(ROOT_DIR, 'server', 'data', 'external-results', 'fuxi', 'outbox');
}

export function getHermesOutboxDir() {
  const configured = String(process.env.HERMES_OUTBOX_DIR || '').trim();
  if (configured) return path.resolve(configured);
  const sibling = path.resolve(ROOT_DIR, '..', 'hermes', 'outbox');
  if (fs.existsSync(sibling)) return sibling;
  return path.join(ROOT_DIR, 'server', 'data', 'external-results', 'hermes', 'outbox');
}

export function getExternalSyncIntervalMs() {
  const raw = Number(process.env.EXTERNAL_SYNC_INTERVAL_MS);
  if (!Number.isFinite(raw) || raw <= 0) return 180_000;
  return Math.max(10_000, Math.round(raw));
}

export function getAccountProfilesSnapshotPath() {
  const configured = String(process.env.ACCOUNT_PROFILES_SNAPSHOT_PATH || '').trim();
  if (configured) return path.resolve(configured);
  return path.join(ROOT_DIR, 'server', 'data', 'shared', 'account-profiles.json');
}

export function getHuitunStorageStatePath() {
  const configured = String(process.env.HUITUN_STORAGE_STATE_PATH || '').trim();
  if (configured) return path.resolve(configured);
  const volcDefault = '/root/apps/fuxi/.secrets/huitun-storage-state.json';
  if (fs.existsSync(volcDefault)) return volcDefault;
  const sibling = path.resolve(ROOT_DIR, '..', 'fuxi', '.secrets', 'huitun-storage-state.json');
  if (fs.existsSync(sibling)) return sibling;
  return volcDefault;
}

export function getHuitunAesKey() {
  const configured = String(process.env.HUITUN_AES_KEY || '').trim();
  if (configured) return configured;
  const harvestScript = String(
    process.env.HUITUN_HARVEST_SCRIPT_PATH || '/root/apps/fuxi/scripts-local/huitun-api-harvest.mjs'
  ).trim();
  if (harvestScript && fs.existsSync(harvestScript)) {
    try {
      const src = fs.readFileSync(harvestScript, 'utf8');
      const m = src.match(/const\s+KEY\s*=\s*["']([^"']+)["']/);
      if (m && m[1]) return m[1];
    } catch {
      return '';
    }
  }
  return '';
}

export function getNoteMonitorStorePath(dbPath) {
  const configured = String(process.env.NOTE_MONITOR_STORE_PATH || '').trim();
  if (configured) return path.resolve(configured);
  const baseDbPath = dbPath || path.join(ROOT_DIR, 'server', 'data', 'db.json');
  return path.join(path.dirname(path.resolve(baseDbPath)), 'note-monitor-store.json');
}

export function getNoteMonitorIntervalMs() {
  const raw = Number(process.env.NOTE_MONITOR_INTERVAL_MS);
  if (!Number.isFinite(raw) || raw <= 0) return 2 * 60 * 60 * 1000;
  return Math.max(60_000, Math.round(raw));
}

export function isNoteMonitorEnabled() {
  return String(process.env.NOTE_MONITOR_ENABLED ?? '1').trim() !== '0';
}

export function getFuxiSkuCatalogPath() {
  const configured = String(process.env.FUXI_SKU_CATALOG_PATH || '').trim();
  if (configured) return path.resolve(configured);
  const volcDefault = '/root/apps/fuxi/data/catalog/sku-master.json';
  if (fs.existsSync(volcDefault)) return volcDefault;
  const sibling = path.resolve(ROOT_DIR, '..', 'fuxi', 'data', 'catalog', 'sku-master.json');
  if (fs.existsSync(sibling)) return sibling;
  return volcDefault;
}

export function getHermesServiceToken() {
  return String(process.env.HERMES_SERVICE_TOKEN || '').trim();
}

export function isProactiveSchedulersEnabled() {
  return String(process.env.SHOWME_DISABLE_PROACTIVE_JOBS ?? '0').trim() !== '1';
}
