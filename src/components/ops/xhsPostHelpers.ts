import type { DailyXhsPost, MicroTask } from '../../types';

function postStatusPriority(post: DailyXhsPost): number {
  if (post.publishStatus === 'pending_confirm') return 3;
  if (post.publishStatus === 'ready' || post.publishStatus === 'claimed') return 2;
  if (post.publishStatus === 'monitored_published') return 1;
  return 0;
}

function postTimestampKey(post: DailyXhsPost): string {
  return String(post.updatedAt || post.confirmedAt || post.aiGeneratedAt || '');
}

/**
 * Pick the most relevant note to load when selecting or opening a creator in Notes Center.
 * Deterministic ordering:
 * 1. Today's unpublished note (pending_confirm > ready/claimed)
 * 2. Any other note from today
 * 3. Any historical unpublished note (pending_confirm > ready/claimed)
 * 4. Most recent dateStr desc, then updatedAt/confirmedAt/aiGeneratedAt desc
 */
export function getPostLinkedTaskIds(
  post: DailyXhsPost | null,
  microTasks: MicroTask[]
): string[] {
  if (!post) return [];
  const seen = new Set<string>();
  const out: string[] = [];

  for (const rawId of Array.isArray(post.sourceTaskIds) ? post.sourceTaskIds : []) {
    const id = String(rawId || '').trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  for (const mt of microTasks) {
    if (mt.consumedByPostId === post.id && !seen.has(mt.id)) {
      seen.add(mt.id);
      out.push(mt.id);
    }
  }
  return out;
}

/**
 * Visibility rule for Note Center:
 * - Never show `planned` empty placeholder stubs.
 * - Standalone notes (no linked task, e.g. external XHS link imitations) appear directly.
 * - Task-backed notes appear only after their source task is approved (or once already released/published).
 */
export function isPostVisibleInNotesCenter(
  post: DailyXhsPost | null,
  microTasks: MicroTask[]
): boolean {
  if (!post) return false;
  if (post.publishStatus === 'planned') return false;
  if (
    post.publishStatus === 'ready' ||
    post.publishStatus === 'claimed' ||
    post.publishStatus === 'monitored_published'
  ) {
    return true;
  }
  const linkedIds = getPostLinkedTaskIds(post, microTasks);
  if (linkedIds.length === 0) return true;
  const linkedTasks = linkedIds
    .map((id) => microTasks.find((t) => t.id === id))
    .filter((t): t is MicroTask => Boolean(t));
  if (linkedTasks.length === 0) return true;
  return linkedTasks.some((t) => t.status === 'approved');
}

export function findBestPostForCreator(
  posts: DailyXhsPost[],
  creatorId: string,
  todayStr: string,
  microTasks?: MicroTask[]
): DailyXhsPost | null {
  if (!creatorId) return null;
  const candidates = posts.filter((p) => {
    if (p.creatorId !== creatorId) return false;
    if (p.publishStatus === 'planned') return false;
    if (microTasks && !isPostVisibleInNotesCenter(p, microTasks)) return false;
    return true;
  });
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const aToday = a.dateStr === todayStr;
    const bToday = b.dateStr === todayStr;
    const aUnpub = a.publishStatus !== 'monitored_published';
    const bUnpub = b.publishStatus !== 'monitored_published';

    const aTodayUnpub = aToday && aUnpub ? 1 : 0;
    const bTodayUnpub = bToday && bUnpub ? 1 : 0;
    if (aTodayUnpub !== bTodayUnpub) return bTodayUnpub - aTodayUnpub;
    if (aTodayUnpub === 1) {
      const diff = postStatusPriority(b) - postStatusPriority(a);
      if (diff !== 0) return diff;
    }

    if (aToday !== bToday) return Number(bToday) - Number(aToday);

    if (aUnpub !== bUnpub) return Number(bUnpub) - Number(aUnpub);
    if (aUnpub) {
      const diff = postStatusPriority(b) - postStatusPriority(a);
      if (diff !== 0) return diff;
    }

    const dateCmp = String(b.dateStr || '').localeCompare(String(a.dateStr || ''));
    if (dateCmp !== 0) return dateCmp;

    return postTimestampKey(b).localeCompare(postTimestampKey(a));
  });

  return candidates[0];
}

export function resolveLinkedTasksForPost(
  post: DailyXhsPost | null,
  microTasks: MicroTask[]
): { tasks: MicroTask[]; missingTaskIds: string[] } {
  const linkedIds = getPostLinkedTaskIds(post, microTasks);
  if (linkedIds.length === 0) return { tasks: [], missingTaskIds: [] };

  const taskMap = new Map(microTasks.map((t) => [t.id, t]));
  const tasks: MicroTask[] = [];
  const missingTaskIds: string[] = [];

  for (const id of linkedIds) {
    const found = taskMap.get(id);
    if (found) {
      tasks.push(found);
    } else {
      missingTaskIds.push(id);
    }
  }

  return { tasks, missingTaskIds };
}

export function findLinkedPostsForTask(
  task: MicroTask | null,
  xhsPosts: DailyXhsPost[]
): DailyXhsPost[] {
  if (!task) return [];
  const seen = new Set<string>();
  const out: DailyXhsPost[] = [];

  for (const p of xhsPosts) {
    const isLinked =
      p.id === task.consumedByPostId ||
      (Array.isArray(p.sourceTaskIds) && p.sourceTaskIds.includes(task.id));
    if (isLinked && !seen.has(p.id)) {
      seen.add(p.id);
      out.push(p);
    }
  }
  return out;
}

export function compareBatchIdsDesc(a = '', b = ''): number {
  const parse = (raw: string) => {
    const s = String(raw || '').trim();
    const m = /^(\d{4}-\d{2}-\d{2})\/v(\d+)$/i.exec(s);
    if (!m) return { date: s, ver: -1, raw: s };
    return { date: m[1], ver: Number(m[2]), raw: s };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa.date !== pb.date) return pb.date.localeCompare(pa.date);
  if (pa.ver !== pb.ver) return pb.ver - pa.ver;
  return pb.raw.localeCompare(pa.raw);
}

/**
 * Select the latest non-revoked Hermes batch per (creatorId, externalTopicId/noteId).
 * Prevents incremental single-blogger batches (which mark previous versions "superseded")
 * from hiding other bloggers' latest generated notes in the default view.
 */
export function selectLatestPostsPerTopic(posts: DailyXhsPost[]): DailyXhsPost[] {
  const byTopic = new Map<string, DailyXhsPost[]>();
  for (const p of posts) {
    if (!p || p.sourceType !== 'hermes_outbox') continue;
    if (p.hermesMeta?.batchStatus === 'revoked') continue;
    const extId = String(p.externalTopicId || p.hermesMeta?.topicId || '').trim();
    const creatorKey = String(p.creatorId || p.hermesMeta?.bloggerId || '').trim();
    const key = `${creatorKey}::${extId || p.id}`;
    const list = byTopic.get(key);
    if (list) list.push(p);
    else byTopic.set(key, [p]);
  }
  const result: DailyXhsPost[] = [];
  for (const list of byTopic.values()) {
    let bestBatchId = '';
    for (const p of list) {
      const bid = String(p.hermesMeta?.batchId || '');
      if (!bestBatchId || compareBatchIdsDesc(bid, bestBatchId) < 0) {
        bestBatchId = bid;
      }
    }
    for (const p of list) {
      if (!bestBatchId || String(p.hermesMeta?.batchId || '') === bestBatchId) {
        result.push(p);
      }
    }
  }
  return result;
}

export interface TopicVersionGroup {
  versionNumber: number;
  label: string;
  batchId: string;
  isOriginal: boolean;
  isLatest: boolean;
  posts: DailyXhsPost[];
  primaryPost: DailyXhsPost;
}

/**
 * Group all non-revoked historical versions of the same (creatorId, externalTopicId)
 * ordered oldest -> newest so original note is V1, regenerated notes are V2, V3, ...
 */
export function getTopicHistoryVersions(
  allPosts: DailyXhsPost[],
  anchorPost: DailyXhsPost | null | undefined
): TopicVersionGroup[] {
  if (!anchorPost) return [];
  const extId = String(anchorPost.externalTopicId || anchorPost.hermesMeta?.topicId || '').trim();
  const creatorKey = String(anchorPost.creatorId || anchorPost.hermesMeta?.bloggerId || '').trim();
  if (!extId) {
    return [
      {
        versionNumber: 1,
        label: 'V1',
        batchId: anchorPost.hermesMeta?.batchId || anchorPost.dateStr || '',
        isOriginal: true,
        isLatest: true,
        posts: [anchorPost],
        primaryPost: anchorPost,
      },
    ];
  }
  const byBatch = new Map<string, DailyXhsPost[]>();
  for (const p of allPosts) {
    if (!p || p.sourceType !== 'hermes_outbox') continue;
    if (p.hermesMeta?.batchStatus === 'revoked') continue;
    const pExt = String(p.externalTopicId || p.hermesMeta?.topicId || '').trim();
    const pCreator = String(p.creatorId || p.hermesMeta?.bloggerId || '').trim();
    if (pExt !== extId || pCreator !== creatorKey) continue;
    const bid = String(p.hermesMeta?.batchId || p.dateStr || 'default');
    const list = byBatch.get(bid);
    if (list) list.push(p);
    else byBatch.set(bid, [p]);
  }
  const sortedBatches = [...byBatch.keys()].sort((a, b) => compareBatchIdsDesc(b, a)); // oldest -> newest
  return sortedBatches.map((batchId, idx) => {
    const posts = (byBatch.get(batchId) || []).sort((a, b) =>
      String(a.hermesMeta?.variantRole || a.hermesMeta?.noteId || a.id).localeCompare(
        String(b.hermesMeta?.variantRole || b.hermesMeta?.noteId || b.id)
      )
    );
    return {
      versionNumber: idx + 1,
      label: `V${idx + 1}`,
      batchId,
      isOriginal: idx === 0,
      isLatest: idx === sortedBatches.length - 1,
      posts,
      primaryPost: posts[0],
    };
  });
}
