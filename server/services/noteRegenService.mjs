import fs from 'node:fs';
import path from 'node:path';
import { getHermesOutboxDir } from '../env.mjs';

function isInsideRoot(rootDir, targetPath) {
  const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath));
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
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
  if (!post || !post.hermesMeta?.batchId || !post.hermesMeta?.noteJsonPath) {
    throw new Error(`未找到笔记 ${target} 或缺少 Hermes 元数据`);
  }

  const hermesDir = getHermesOutboxDir();
  const noteJsonPath = path.resolve(
    hermesDir,
    post.hermesMeta.batchId,
    post.hermesMeta.noteJsonPath
  );
  if (!isInsideRoot(hermesDir, noteJsonPath)) {
    throw new Error('非法的 Hermes 笔记路径');
  }

  const noteDir = path.dirname(noteJsonPath);
  const layoutIrPath = path.join(noteDir, 'layout-ir.json');
  if (fs.existsSync(layoutIrPath) && isInsideRoot(hermesDir, layoutIrPath)) {
    return {
      sourceKind: 'layout_ir',
      filePath: layoutIrPath,
      data: JSON.parse(fs.readFileSync(layoutIrPath, 'utf8')),
    };
  }

  if (!fs.existsSync(noteJsonPath)) {
    throw new Error(`未找到笔记快照文件：${noteJsonPath}`);
  }
  return {
    sourceKind: 'note_json',
    filePath: noteJsonPath,
    data: JSON.parse(fs.readFileSync(noteJsonPath, 'utf8')),
  };
}
