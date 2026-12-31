import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getHermesOutboxDir } from '../env.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import { NoteIRSchema, formatBodyCopy } from '../renderer/hermes-core.mjs';
import { callKimiFlashForRegen } from './llmService.mjs';
import { renderNoteWithHermesBundle } from './hermesRendererService.mjs';
import { syncHermesOutbox } from './externalResultsSyncService.mjs';

const FORBIDDEN_POINTER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const PROTECTED_TOP_KEYS = new Set(['noteId', 'visualTemplate', 'subVariant', 'benchmarkLock']);

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256String(str) {
  return sha256Buffer(Buffer.from(String(str || ''), 'utf8'));
}

function isInsideRoot(rootDir, targetPath) {
  const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath));
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function unescapePointerToken(tok) {
  return String(tok).replace(/~1/g, '/').replace(/~0/g, '~');
}

/**
 * Pure RFC-6902 subset applier (replace / add / remove) with prototype-pollution
 * and immutable top-level field guards. Returns a deep-cloned patched copy.
 */
export function applyJsonPatchSafe(sourceDoc, ops) {
  if (!Array.isArray(ops)) {
    throw new Error('JSON Patch ops 必须是数组');
  }
  const doc = structuredClone(sourceDoc);
  const applied = [];

  for (let i = 0; i < ops.length; i++) {
    const entry = ops[i];
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Patch[${i}] 不是合法对象`);
    }
    const op = String(entry.op || '').trim();
    const rawPath = String(entry.path || '').trim();
    if (!['replace', 'add', 'remove'].includes(op)) {
      throw new Error(`Patch[${i}] 不支持的 op: ${op}`);
    }
    if (!rawPath.startsWith('/')) {
      throw new Error(`Patch[${i}] path 必须以 / 开头: ${rawPath}`);
    }
    const tokens = rawPath.split('/').slice(1).map(unescapePointerToken);
    if (tokens.length === 0 || tokens.some((t) => FORBIDDEN_POINTER_KEYS.has(t))) {
      throw new Error(`Patch[${i}] 包含非法路径: ${rawPath}`);
    }
    if (PROTECTED_TOP_KEYS.has(tokens[0])) {
      throw new Error(`Patch[${i}] 禁止修改受保护字段 /${tokens[0]}`);
    }

    let parent = doc;
    for (let j = 0; j < tokens.length - 1; j++) {
      const seg = tokens[j];
      if (Array.isArray(parent)) {
        const idx = Number(seg);
        if (!Number.isInteger(idx) || idx < 0 || idx >= parent.length) {
          throw new Error(`Patch[${i}] 数组下标越界: ${rawPath}`);
        }
        parent = parent[idx];
      } else if (parent && typeof parent === 'object' && seg in parent) {
        parent = parent[seg];
      } else {
        throw new Error(`Patch[${i}] 路径不存在: ${rawPath}`);
      }
    }

    const leaf = tokens[tokens.length - 1];
    if (Array.isArray(parent)) {
      if (op === 'add' && leaf === '-') {
        parent.push(structuredClone(entry.value));
      } else {
        const idx = Number(leaf);
        if (!Number.isInteger(idx) || idx < 0 || (op === 'replace' ? idx >= parent.length : idx > parent.length)) {
          throw new Error(`Patch[${i}] 目标数组下标非法: ${rawPath}`);
        }
        if (op === 'replace') parent[idx] = structuredClone(entry.value);
        else if (op === 'add') parent.splice(idx, 0, structuredClone(entry.value));
        else if (op === 'remove') parent.splice(idx, 1);
      }
    } else if (parent && typeof parent === 'object') {
      // Allow replace on an omitted optional field inside an existing object;
      // Zod validation + detectDroppedPatchPaths will catch any non-schema key immediately.
      if (op === 'remove') delete parent[leaf];
      else parent[leaf] = structuredClone(entry.value);
    } else {
      throw new Error(`Patch[${i}] 父节点不可写: ${rawPath}`);
    }
    applied.push({ op, path: rawPath });
  }

  return { doc, appliedCount: applied.length, applied };
}

/**
 * Detect any patch paths from replace/add ops that Zod silently stripped during validation.
 */
export function detectDroppedPatchPaths(ops, validatedDoc) {
  const dropped = [];
  if (!Array.isArray(ops)) return dropped;
  for (const entry of ops) {
    if (!entry || (entry.op !== 'replace' && entry.op !== 'add')) continue;
    const rawPath = String(entry.path || '').trim();
    if (!rawPath.startsWith('/')) continue;
    const tokens = rawPath.split('/').slice(1).map(unescapePointerToken);
    let cur = validatedDoc;
    let exists = true;
    for (let j = 0; j < tokens.length; j++) {
      const seg = tokens[j];
      if (Array.isArray(cur)) {
        const idx = seg === '-' ? cur.length - 1 : Number(seg);
        if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) {
          exists = false;
          break;
        }
        cur = cur[idx];
      } else if (cur && typeof cur === 'object' && seg in cur) {
        cur = cur[seg];
      } else {
        exists = false;
        break;
      }
    }
    if (!exists || cur === undefined) {
      dropped.push(rawPath);
    }
  }
  return dropped;
}

function resolveNoteJsonAbs(hermesDir, post) {
  const batchId = String(post?.hermesMeta?.batchId || '').trim();
  const noteId = String(post?.hermesMeta?.noteId || '').trim();
  const relNoteJson =
    String(post?.hermesMeta?.noteJsonPath || '').trim() ||
    (noteId ? path.posix.join('notes', noteId, 'note.json') : '');
  if (!batchId || !relNoteJson) return null;
  const noteJsonPath = path.resolve(hermesDir, batchId, relNoteJson);
  if (!isInsideRoot(hermesDir, noteJsonPath)) return null;
  return noteJsonPath;
}

export function hasSelfContainedLayoutIr(db, noteId) {
  try {
    const target = String(noteId || '').trim();
    const post = (db.xhsPosts || []).find(
      (p) => p && (p.id === target || p.hermesMeta?.noteId === target)
    );
    if (!post) return false;
    const hermesDir = getHermesOutboxDir();
    const noteJsonPath = resolveNoteJsonAbs(hermesDir, post);
    if (!noteJsonPath) return false;
    return fs.existsSync(path.join(path.dirname(noteJsonPath), 'layout-ir.json'));
  } catch {
    return false;
  }
}

/**
 * 读取笔记的 Layout-IR（若 outbox 中已随笔记导出 layout-ir.json 则优先读取，
 * 否则回退读取已发布的 note.json 文本/元数据快照）。
 */
export async function getNoteLayoutIr(db, noteId) {
  const target = String(noteId || '').trim();
  const post = (db.xhsPosts || []).find(
    (p) => p && (p.id === target || p.hermesMeta?.noteId === target)
  );
  if (!post || !post.hermesMeta?.batchId) {
    throw new Error(`未找到笔记 ${target} 或缺少 Hermes 元数据`);
  }

  const hermesDir = getHermesOutboxDir();
  const noteJsonPath = resolveNoteJsonAbs(hermesDir, post);
  if (!noteJsonPath) {
    throw new Error('非法的 Hermes 笔记路径');
  }

  const noteDir = path.dirname(noteJsonPath);
  const layoutIrPath = path.join(noteDir, 'layout-ir.json');
  const renderAssetsDir = path.join(noteDir, 'render-assets');
  if (fs.existsSync(layoutIrPath) && isInsideRoot(hermesDir, layoutIrPath)) {
    return {
      post,
      hermesDir,
      noteDir,
      noteJsonPath,
      layoutIrPath,
      renderAssetsDir: fs.existsSync(renderAssetsDir) ? renderAssetsDir : null,
      sourceKind: 'layout_ir',
      filePath: layoutIrPath,
      data: JSON.parse(fs.readFileSync(layoutIrPath, 'utf8')),
    };
  }

  if (!fs.existsSync(noteJsonPath)) {
    throw new Error(`未找到笔记快照文件：${noteJsonPath}`);
  }
  return {
    post,
    hermesDir,
    noteDir,
    noteJsonPath,
    layoutIrPath: null,
    renderAssetsDir: null,
    sourceKind: 'note_json',
    filePath: noteJsonPath,
    data: JSON.parse(fs.readFileSync(noteJsonPath, 'utf8')),
  };
}

function allocateNextBatchVersion(hermesDir, publishDate) {
  const dateDir = path.join(hermesDir, publishDate);
  let maxVer = 0;
  if (fs.existsSync(dateDir)) {
    for (const entry of fs.readdirSync(dateDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const m = /^v(\d+)$/i.exec(entry.name);
      if (m) maxVer = Math.max(maxVer, Number(m[1]));
    }
  }
  const indexPath = path.join(hermesDir, 'index.json');
  if (fs.existsSync(indexPath)) {
    try {
      const idx = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      for (const b of idx.batches || []) {
        if (b?.publishDate === publishDate) {
          maxVer = Math.max(maxVer, Number(b.version || 0));
          const m = /\/v(\d+)$/i.exec(String(b.batchId || ''));
          if (m) maxVer = Math.max(maxVer, Number(m[1]));
        }
      }
    } catch {
      // ignore corrupted index
    }
  }
  return maxVer + 1;
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

function formatCommentKit(note) {
  if (!note?.commentKit) return null;
  const archetypeMap = {
    value_add: '补充价值型置顶',
    discussion_prompt: '引导讨论型置顶',
    experience_guide: '引导体验型置顶',
  };
  const pinned = note.commentKit.pinnedComment;
  if (!pinned?.text) return null;
  const lines = [
    `【置顶评论 · ${archetypeMap[pinned.archetype] || pinned.archetype}】`,
    pinned.text,
  ];
  if (Array.isArray(note.commentKit.faqReplies) && note.commentKit.faqReplies.length) {
    lines.push('', '【高频评论回复参考】');
    for (const faq of note.commentKit.faqReplies) {
      lines.push(`Q: ${faq.question}`, `A: ${faq.reply}`, '');
    }
  }
  return lines.join('\n').trim() + '\n';
}

function updateRegenRecord(db, saveDb, requestId, patch) {
  const nowLabel = getBeijingNow().label;
  const item = (Array.isArray(db.regenerationQueue) ? db.regenerationQueue : []).find(
    (x) => x && x.requestId === requestId
  );
  if (!item) return null;
  Object.assign(item, patch, { updatedAt: nowLabel });

  const oldPost = (db.xhsPosts || []).find((p) => p && p.id === item.postId);
  if (oldPost) {
    if (oldPost.regenerationRequest?.requestId === requestId) {
      oldPost.regenerationRequest = { ...item };
    }
    if (Array.isArray(oldPost.regenerationHistory)) {
      const idx = oldPost.regenerationHistory.findIndex((h) => h && h.requestId === requestId);
      if (idx >= 0) oldPost.regenerationHistory[idx] = { ...item };
    }
    oldPost.updatedAt = nowLabel;
  }
  saveDb();
  return { ...item };
}

function appendAuditLog(db, saveDb, entry) {
  if (!Array.isArray(db.regenAuditLogs)) db.regenAuditLogs = [];
  db.regenAuditLogs.unshift(entry);
  db.regenAuditLogs = db.regenAuditLogs.slice(0, 500);
  saveDb();
}

/**
 * Self-contained ShowMe regeneration pipeline (Scheme A — zero runtime dependency on Hermes):
 * 1. Read note's layout-ir.json + render-assets/
 * 2. Call online Kimi Flash for minimal RFC-6902 JSON Patch
 * 3. Apply patch safely + validate with Zod NoteIRSchema (atomic reject on error)
 * 4. Re-render slides + contact sheet via ShowMe's bundled Playwright renderer + sharp
 * 5. Publish as a new batch version v<N+1> (preserving original V1 untouched!) and sync into db.xhsPosts
 */
export async function runShowMeSelfRegeneration({
  db,
  saveDb,
  requestId,
  postId,
  feedback,
  revisionScope = 'full_note',
}) {
  let stagingDir = '';
  const startedAtIso = new Date().toISOString();

  const markProgress = (patch) => {
    if (requestId) {
      updateRegenRecord(db, saveDb, requestId, patch);
    }
  };

  try {
    markProgress({
      status: 'running',
      stage: 'fetching_ir',
      progress: 15,
      startedAt: startedAtIso,
      progressMessage: '正在读取笔记 Layout-IR 与素材包...',
      error: '',
    });

    const snapshot = await getNoteLayoutIr(db, postId);
    if (snapshot.sourceKind !== 'layout_ir') {
      throw new Error(
        '该篇笔记 V1 上传时未携带 layout-ir.json，无法进行无损参数级重渲；请先补齐该笔记的 Layout-IR 与素材包'
      );
    }

    const oldNoteMeta = fs.existsSync(snapshot.noteJsonPath)
      ? JSON.parse(fs.readFileSync(snapshot.noteJsonPath, 'utf8'))
      : {};
    const manifestPath = snapshot.renderAssetsDir
      ? path.join(snapshot.renderAssetsDir, 'manifest.json')
      : null;
    const renderManifest =
      manifestPath && fs.existsSync(manifestPath)
        ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
        : { items: {} };

    markProgress({
      status: 'running',
      stage: 'patching',
      progress: 35,
      progressMessage: '正在调用 Kimi Flash 计算最小合法 JSON Patch...',
    });

    const kimiResult = await callKimiFlashForRegen(
      snapshot.data.noteId || postId,
      snapshot.data,
      feedback,
      revisionScope
    );
    const modelUnsupported = Array.isArray(kimiResult.unsupported) ? kimiResult.unsupported : [];
    if (kimiResult.ops.length === 0) {
      const reason =
        modelUnsupported.length > 0
          ? `当前模板不支持以下修改要求：${modelUnsupported.join('；')}`
          : 'Kimi 未返回任何有效修改操作（ops 为空），已保留原版不变';
      throw new Error(reason);
    }

    markProgress({
      status: 'running',
      stage: 'patching',
      progress: 55,
      progressMessage: `已生成 ${kimiResult.ops.length} 条修改操作，正在应用并执行 Zod Schema 校验...`,
    });

    const patchedRes = applyJsonPatchSafe(snapshot.data, kimiResult.ops);
    const validated = NoteIRSchema.safeParse(patchedRes.doc);
    if (!validated.success) {
      const issueSummary = validated.error.issues
        .slice(0, 4)
        .map((iss) => `${iss.path.join('.') || '<root>'}: ${iss.message}`)
        .join('；');
      throw new Error(`Layout-IR Schema 校验未通过（已回滚保留原版）：${issueSummary}`);
    }
    const newNoteIr = validated.data;
    const droppedPaths = detectDroppedPatchPaths(kimiResult.ops, newNoteIr);
    const unsupportedNotes = [
      ...modelUnsupported,
      ...droppedPaths.map((p) => `模板暂不支持字段 ${p}（已跳过未修改）`),
    ];
    if (droppedPaths.length >= kimiResult.ops.length && kimiResult.ops.length > 0) {
      throw new Error(
        `所有修改字段均不被当前模板支持，已跳过未生成新版本：${unsupportedNotes.join('；')}`
      );
    }

    stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-regen-'));
    markProgress({
      status: 'running',
      stage: 'rendering',
      progress: 68,
      progressMessage: `正在使用内置渲染器重渲 ${newNoteIr.slides.length} 张配图...`,
    });

    const rendered = await renderNoteWithHermesBundle({
      noteIr: newNoteIr,
      manifest: renderManifest,
      renderAssetsDir: snapshot.renderAssetsDir,
      outDir: stagingDir,
      onSlideDone: async (done, total) => {
        const pct = 68 + Math.round((done / Math.max(1, total)) * 18);
        markProgress({
          status: 'running',
          stage: 'rendering',
          progress: Math.min(86, pct),
          progressMessage: `正在重渲配图（${done}/${total}）...`,
        });
      },
    });

    markProgress({
      status: 'running',
      stage: 'uploading',
      progress: 90,
      progressMessage: '正在写入新版本并保留 V1 原版记录...',
    });

    const publishDate = String(
      oldNoteMeta.publishDate ||
        snapshot.post.hermesMeta?.publishDate ||
        snapshot.post.dateStr ||
        getBeijingNow().dateStr
    );
    const nextVer = allocateNextBatchVersion(snapshot.hermesDir, publishDate);
    const versionTag = `v${nextVer}`;
    const newBatchId = `${publishDate}/${versionTag}`;
    const noteId = newNoteIr.noteId;
    const prevBatchId = snapshot.post.hermesMeta?.batchId || '';
    const batchDir = path.join(snapshot.hermesDir, publishDate, versionTag);
    const newNoteDir = path.join(batchDir, 'notes', noteId);
    const newSlidesDir = path.join(newNoteDir, 'slides');
    fs.mkdirSync(newSlidesDir, { recursive: true });

    const noteSlides = [];
    const manifestSlides = [];
    for (const s of rendered.slides) {
      const dst = path.join(newSlidesDir, s.fileName);
      fs.copyFileSync(s.filePath, dst);
      const buf = fs.readFileSync(dst);
      const sha = sha256Buffer(buf);
      noteSlides.push({
        index: s.index,
        slideId: s.slideId,
        role: s.role,
        path: `slides/${s.fileName}`,
        width: s.width,
        height: s.height,
        bytes: s.bytes,
        sha256: sha,
      });
      manifestSlides.push({
        index: s.index,
        path: `notes/${noteId}/slides/${s.fileName}`,
        width: s.width,
        height: s.height,
        bytes: s.bytes,
        sha256: sha,
      });
    }
    if (fs.existsSync(rendered.contactSheetPath)) {
      fs.copyFileSync(rendered.contactSheetPath, path.join(newNoteDir, 'contact-sheet.jpg'));
    }

    const formattedCopy = formatBodyCopy(newNoteIr.bodyCopy);
    fs.writeFileSync(path.join(newNoteDir, 'copy.txt'), formattedCopy, 'utf8');
    const commentKitTxt = formatCommentKit(newNoteIr);
    if (commentKitTxt) {
      fs.writeFileSync(path.join(newNoteDir, 'comment-kit.txt'), commentKitTxt, 'utf8');
    }
    fs.writeFileSync(
      path.join(newNoteDir, 'layout-ir.json'),
      JSON.stringify(newNoteIr, null, 2) + '\n',
      'utf8'
    );
    if (snapshot.renderAssetsDir && fs.existsSync(snapshot.renderAssetsDir)) {
      copyDirRecursive(snapshot.renderAssetsDir, path.join(newNoteDir, 'render-assets'));
    }

    const packagedAt = new Date().toISOString();
    const auditPayload = {
      noteId,
      title: newNoteIr.title,
      generatedBy: 'showme_self_regen',
      model: kimiResult.model,
      feedback,
      summary: kimiResult.summary,
      opsApplied: kimiResult.ops.length - droppedPaths.length,
      droppedPaths,
      unsupportedNotes,
      previousBatchId: prevBatchId,
      passed: true,
      pageErrors: rendered.pageErrors,
      regeneratedAt: packagedAt,
    };
    fs.writeFileSync(
      path.join(newNoteDir, 'audit.json'),
      JSON.stringify(auditPayload, null, 2) + '\n',
      'utf8'
    );

    const title = String(newNoteIr.title || oldNoteMeta.publish?.title || '').trim();
    const newNotePayload = {
      ...oldNoteMeta,
      schemaVersion: oldNoteMeta.schemaVersion || '1.0.0',
      batchId: newBatchId,
      publishDate,
      generatedDate: getBeijingNow().dateStr,
      versionTag,
      runTag: `showme-regen-${requestId || Date.now()}`,
      noteId,
      topicId: newNoteIr.metadata?.topicId || oldNoteMeta.topicId || snapshot.post.externalTopicId || '',
      blogger: oldNoteMeta.blogger || {
        id: snapshot.post.creatorId,
        code: snapshot.post.hermesMeta?.bloggerCode || '',
        name: snapshot.post.hermesMeta?.bloggerName || newNoteIr.accountName || '',
      },
      publish: {
        ...(oldNoteMeta.publish || {}),
        title,
        titleCharCount: Array.from(title).length,
        altTitles: newNoteIr.metadata?.altTitles || oldNoteMeta.publish?.altTitles || [],
        bodyText: formattedCopy.trim(),
        copyTemplate: newNoteIr.bodyCopy?.copyTemplate || oldNoteMeta.publish?.copyTemplate || '',
        hashtags: newNoteIr.bodyCopy?.hashtags || oldNoteMeta.publish?.hashtags || [],
        pinnedComment: newNoteIr.commentKit?.pinnedComment || oldNoteMeta.publish?.pinnedComment || null,
        faqReplies: newNoteIr.commentKit?.faqReplies || oldNoteMeta.publish?.faqReplies || [],
      },
      slides: noteSlides,
      artifacts: {
        contactSheet: 'contact-sheet.jpg',
        audit: 'audit.json',
        copyTxt: 'copy.txt',
        commentKitTxt: commentKitTxt ? 'comment-kit.txt' : null,
        publishCardMd: null,
        layoutIr: 'layout-ir.json',
      },
      qa: {
        passed: true,
        totals: { slides: rendered.slides.length },
      },
      regeneratedFrom: {
        batchId: prevBatchId,
        postId: snapshot.post.id,
        requestId: requestId || null,
        feedback,
        summary: kimiResult.summary,
        unsupportedNotes,
        model: kimiResult.model,
        regeneratedAt: packagedAt,
      },
    };
    const noteJsonStr = JSON.stringify(newNotePayload, null, 2) + '\n';
    fs.writeFileSync(path.join(newNoteDir, 'note.json'), noteJsonStr, 'utf8');
    const noteJsonSha256 = sha256String(noteJsonStr);

    const manifestNotes = [
      {
        noteId,
        topicId: newNotePayload.topicId,
        bloggerId: newNotePayload.blogger.id,
        bloggerCode: newNotePayload.blogger.code,
        bloggerName: newNotePayload.blogger.name,
        variantRole: oldNoteMeta.tracking?.variantRole || snapshot.post.hermesMeta?.variantRole || 'A',
        title,
        titleCharCount: newNotePayload.publish.titleCharCount,
        slideCount: rendered.slides.length,
        visualTemplate: newNoteIr.visualTemplate,
        subVariant: newNoteIr.subVariant,
        publishSlot: oldNoteMeta.publish?.suggestedSlot || '',
        aiDisclosureRequired: Boolean(oldNoteMeta.publish?.aiDisclosureRequired),
        aiSkuCount: Number(oldNoteMeta.publish?.aiSkuCount || 0),
        qaPassed: true,
        noteJsonPath: `notes/${noteId}/note.json`,
        noteJsonSha256,
        slides: manifestSlides,
      },
    ];
    const contentSha256 = sha256String(JSON.stringify(manifestNotes));
    const manifestObj = {
      schemaVersion: '1.0.0',
      batchId: newBatchId,
      publishDate,
      generatedDate: getBeijingNow().dateStr,
      version: nextVer,
      versionTag,
      runTag: newNotePayload.runTag,
      supersedes: prevBatchId || null,
      packagedAt,
      stats: {
        totalNotes: 1,
        totalSlides: rendered.slides.length,
        zeroAiNotes: Number(oldNoteMeta.publish?.aiSkuCount || 0) === 0 ? 1 : 0,
      },
      contentSha256,
      notes: manifestNotes,
    };
    fs.writeFileSync(
      path.join(batchDir, 'manifest.json'),
      JSON.stringify(manifestObj, null, 2) + '\n',
      'utf8'
    );

    // Update outbox/index.json atomically (keep V1 intact as active so both versions remain browsable!)
    const indexPath = path.join(snapshot.hermesDir, 'index.json');
    const curIndex = fs.existsSync(indexPath)
      ? JSON.parse(fs.readFileSync(indexPath, 'utf8'))
      : { schemaVersion: '1.0.0', batches: [] };
    const batches = Array.isArray(curIndex.batches) ? [...curIndex.batches] : [];
    batches.unshift({
      batchId: newBatchId,
      publishDate,
      generatedDate: getBeijingNow().dateStr,
      version: nextVer,
      versionTag,
      runTag: newNotePayload.runTag,
      status: 'active',
      supersedes: prevBatchId || null,
      manifestPath: `${publishDate}/${versionTag}/manifest.json`,
      noteCount: 1,
      totalSlides: rendered.slides.length,
      zeroAiNotes: manifestObj.stats.zeroAiNotes,
      qaPassed: true,
      packagedAt,
      contentSha256,
      gitCommit: 'showme-self-regen',
    });
    const nextIndex = {
      ...curIndex,
      updatedAt: packagedAt,
      latestBatchId: newBatchId,
      latestPublishDate: publishDate,
      batches,
    };
    fs.writeFileSync(indexPath + '.tmp', JSON.stringify(nextIndex, null, 2) + '\n', 'utf8');
    fs.renameSync(indexPath + '.tmp', indexPath);

    syncHermesOutbox(db, snapshot.hermesDir);
    saveDb();

    const newPostId = `hermes-${publishDate}-${versionTag}-${noteId}`;
    const unsupportedSuffix =
      unsupportedNotes.length > 0
        ? `｜未修改（当前模板不支持）：${unsupportedNotes.join('；')}`
        : '';
    const finalMsg =
      (kimiResult.summary
        ? `新版本 ${newBatchId} 已生成：${kimiResult.summary}`
        : `新版本 ${newBatchId} 已生成并同步完成`) + unsupportedSuffix;
    markProgress({
      status: 'completed',
      stage: 'completed',
      progress: 100,
      progressMessage: finalMsg,
      unsupportedNotes,
      droppedPaths,
      completedAt: getBeijingNow().label,
      completedByNoteId: noteId,
      completedByBatchId: newBatchId,
      completedByPostId: newPostId,
    });

    appendAuditLog(db, saveDb, {
      note_id: noteId,
      post_id: postId,
      request_id: requestId || null,
      new_batch_id: newBatchId,
      new_post_id: newPostId,
      timestamp: packagedAt,
      feedback_text: feedback,
      revision_scope: revisionScope,
      model: kimiResult.model,
      summary: kimiResult.summary,
      patch_applied: kimiResult.ops,
      dropped_paths: droppedPaths,
      unsupported_notes: unsupportedNotes,
      status: 'success',
    });

    return {
      ok: true,
      requestId,
      previousBatchId: prevBatchId,
      newBatchId,
      newPostId,
      noteId,
      summary: kimiResult.summary,
      opsApplied: kimiResult.ops.length - droppedPaths.length,
      droppedPaths,
      unsupportedNotes,
      rendered: true,
      slides: rendered.slides.length,
    };
  } catch (err) {
    const msg = err?.message || String(err);
    markProgress({
      status: 'failed',
      stage: 'failed',
      progressMessage: `重生成失败（原版 V1 未受影响）：${msg}`,
      error: msg,
    });
    appendAuditLog(db, saveDb, {
      note_id: postId,
      post_id: postId,
      request_id: requestId || null,
      timestamp: new Date().toISOString(),
      feedback_text: feedback,
      revision_scope: revisionScope,
      patch_applied: null,
      status: 'failed',
      error: msg,
    });
    throw err;
  } finally {
    if (stagingDir) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  }
}
