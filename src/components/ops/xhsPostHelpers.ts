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
export function findBestPostForCreator(
  posts: DailyXhsPost[],
  creatorId: string,
  todayStr: string
): DailyXhsPost | null {
  if (!creatorId) return null;
  const candidates = posts.filter((p) => p.creatorId === creatorId);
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
