#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = {
    baseUrl: process.env.SHOWME_BASE_URL || 'https://showme.datapartage.com',
    sessionFile:
      process.env.SHOWME_SESSION_FILE ||
      path.resolve(process.cwd(), '.showme-cli-session.json'),
    outDir: path.resolve(process.cwd(), 'ratings-export'),
    date: '',
    type: 'all',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--base-url' && argv[i + 1]) args.baseUrl = argv[++i];
    else if (a === '--session-file' && argv[i + 1]) args.sessionFile = path.resolve(argv[++i]);
    else if (a === '--out-dir' && argv[i + 1]) args.outDir = path.resolve(argv[++i]);
    else if (a === '--date' && argv[i + 1]) args.date = argv[++i];
    else if (a === '--type' && argv[i + 1]) args.type = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: node scripts/pull-ratings.mjs [--base-url URL] [--session-file FILE] [--out-dir DIR] [--date YYYY-MM-DD] [--type all|topics|notes]'
      );
      process.exit(0);
    }
  }
  return args;
}

function readToken(sessionFile, baseUrl) {
  if (process.env.SHOWME_TOKEN && process.env.SHOWME_TOKEN.trim()) {
    return process.env.SHOWME_TOKEN.trim();
  }
  if (!fs.existsSync(sessionFile)) {
    throw new Error(`未找到 SHOWME_TOKEN 环境变量或会话文件：${sessionFile}`);
  }
  const raw = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
  const norm = baseUrl.replace(/\/+$/, '');
  const entry = raw?.[norm] || raw?.[norm + '/'] || raw?.[baseUrl];
  if (!entry?.token) {
    throw new Error(`会话文件中未找到 ${norm} 的 token`);
  }
  return entry.token;
}

async function fetchJson(baseUrl, apiPath, token) {
  const url = `${baseUrl.replace(/\/+$/, '')}${apiPath}`;
  const resp = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(30_000),
  });
  const text = await resp.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!resp.ok) {
    throw new Error(`GET ${apiPath} failed (${resp.status}): ${json?.error || text}`);
  }
  return json;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const token = readToken(args.sessionFile, args.baseUrl);
  fs.mkdirSync(args.outDir, { recursive: true });
  const dateSuffix = args.date || 'latest';
  const qsDate = args.date ? `&date=${encodeURIComponent(args.date)}` : '';

  if (args.type === 'all' || args.type === 'topics') {
    const topicData = await fetchJson(
      args.baseUrl,
      `/api/admin/ratings/export?type=topics&format=json${qsDate}`,
      token
    );
    const outPath = path.join(args.outDir, `fuxi-topic-ratings-${dateSuffix}.json`);
    fs.writeFileSync(outPath, JSON.stringify(topicData, null, 2) + '\n', 'utf8');
    console.log(`[pull-ratings] Saved ${topicData.topics?.length || 0} topic ratings -> ${outPath}`);
  }

  if (args.type === 'all' || args.type === 'notes') {
    const noteData = await fetchJson(
      args.baseUrl,
      `/api/admin/ratings/export?type=notes&format=json${qsDate}`,
      token
    );
    const outPath = path.join(args.outDir, `hermes-note-ratings-${dateSuffix}.json`);
    fs.writeFileSync(outPath, JSON.stringify(noteData, null, 2) + '\n', 'utf8');
    console.log(`[pull-ratings] Saved ${noteData.notes?.length || 0} note ratings -> ${outPath}`);
  }
}

main().catch((err) => {
  console.error('[pull-ratings] Error:', err?.message || err);
  process.exit(1);
});
