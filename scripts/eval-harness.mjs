#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveGeneCardForCreator } from '../server/services/geneCardRegistry.mjs';
import { routeProductionSpec } from '../server/services/productionRouterService.mjs';
import { buildFactPack } from '../server/services/factPackService.mjs';
import {
  buildIndustrialCandidatePlan,
  runIndustrialCandidateHarness,
} from '../server/services/noteProductionHarness.mjs';
import { closeVisualRendererBrowser } from '../server/services/visualCardRenderer.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATASETS_DIR = path.resolve(__dirname, '../knowledge/datasets');
const useLive = process.argv.includes('--live');
const limitArg = process.argv.find((a) => a.startsWith('--limit='));
const sampleLimit = limitArg ? Math.max(1, Number(limitArg.split('=')[1]) || 8) : 8;

async function main() {
  if (!fs.existsSync(DATASETS_DIR)) {
    console.error('Missing knowledge/datasets directory');
    process.exit(1);
  }
  const files = fs
    .readdirSync(DATASETS_DIR)
    .filter((f) => f.endsWith('_corpus.json'))
    .sort()
    .slice(0, sampleLimit);

  const rows = [];
  const t0All = Date.now();

  try {
    for (const file of files) {
      const data = JSON.parse(fs.readFileSync(path.join(DATASETS_DIR, file), 'utf8'));
      const profile = data.profile || {};
      const holdoutIds = new Set(data.splits?.holdout_r3 || []);
      const sampleNote =
        (data.detailedNotes || []).find((n) => holdoutIds.has(n.noteId)) ||
        (data.detailedNotes || [])[0];
      if (!sampleNote) continue;

      const creator = {
        id: `eval-${profile.redId || file}`,
        name: profile.nickname || file,
        xhsAccountId: profile.redId || '',
        niche: '护肤',
        benchmarkAccounts: [],
        defaultKeywords: ['护肤', '成分'],
      };
      const org = { id: 'org-eval', industry: '护肤美妆' };
      const geneCard = resolveGeneCardForCreator(creator);
      const topic = {
        id: `eval-t-${sampleNote.noteId}`,
        title: String(sampleNote.title || '护肤实测').slice(0, 24),
        summary: String(sampleNote.desc || '').slice(0, 120),
        isAd: Boolean(sampleNote.is_goods_note),
      };
      const task = {
        id: `eval-mt-${sampleNote.noteId}`,
        title: topic.title,
        submission: {
          inputText: String(sampleNote.desc || '').slice(0, 220),
          imageUrls: [],
        },
      };
      const productionSpec = routeProductionSpec({
        topic,
        creator,
        org,
        contentFormat: sampleNote.type === 'video' ? 'video_script' : 'image_post',
      });
      const factPack = buildFactPack({ topic, task, creator, org, db: { skuAssets: [] } });
      const post = {
        id: `eval-post-${sampleNote.noteId}`,
        creatorId: creator.id,
        dateStr: '2026-12-22',
        title: topic.title,
        body: '',
        tags: [],
        imageUrls: [],
        contentFormat: sampleNote.type === 'video' ? 'video_script' : 'image_post',
        productionSpec,
        publishStatus: 'pending_confirm',
      };

      const start = Date.now();
      const db = {
        contentTopics: [topic],
        skuAssets: [],
        forbiddenWordSettings: { customRules: [], overrides: {}, disabledIds: [] },
        integrationConfig: { imageGenEnabled: false },
        llmConfig: useLive
          ? {
              enabled: true,
              geminiBaseUrl: process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
              geminiApiKey: process.env.OPENROUTER_API_KEY || process.env.GEMINI_API_KEY || '',
              baseUrl: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1',
              apiKey: process.env.DEEPSEEK_API_KEY || '',
            }
          : { enabled: false },
      };
      const plan = buildIndustrialCandidatePlan({ creator, org, db, topic, post }).slice(0, 1);
      const cands = await runIndustrialCandidateHarness({
        post,
        topic,
        task,
        creator,
        org,
        db,
        llmConfig: db.llmConfig,
        useLlm: useLive,
        allowAiImageFallback: false,
        explicitPlan: plan,
      });
      const latencyMs = Date.now() - start;
      const cand = cands[0];
      const checks = cand?.harnessReport?.checks || [];
      const isOk = (id) => checks.find((c) => c.id === id)?.status !== 'warn';

      rows.push({
        account: geneCard.name,
        proto: productionSpec.prototype,
        anchor: productionSpec.anchorLevel,
        overall: cand?.harnessReport?.overall || 'warn',
        quantOk: isOk('quantitative_lock'),
        clicheOk: isOk('ai_cliche_blacklist'),
        countOk: isOk('sku_count_consistency'),
        safetyOk: isOk('domain_safety_firewall'),
        quantTotal: factPack.quantitativeParams.length,
        latencyMs,
      });
    }

    const n = rows.length || 1;
    const pct = (fn) => `${Math.round((rows.filter(fn).length / n) * 100)}%`;
    console.log('\n=== ShowMe v5.0 Harness 离线评测成绩单 ===');
    console.log(`模式: ${useLive ? 'LIVE LLM' : 'Deterministic Offline'} | 样本数: ${rows.length} | 总耗时: ${Date.now() - t0All}ms`);
    console.table(rows);
    console.log(
      `汇总 -> 定量无损率: ${pct((r) => r.quantOk)} | 无AI烂梗率: ${pct((r) => r.clicheOk)} | 计数一致率: ${pct((r) => r.countOk)} | 科学合规率: ${pct((r) => r.safetyOk)}`
    );
  } finally {
    await closeVisualRendererBrowser();
  }
}

main().catch(async (err) => {
  console.error(err);
  await closeVisualRendererBrowser();
  process.exit(1);
});
