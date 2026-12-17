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
