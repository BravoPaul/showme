export interface RankableTopic {
  id: string;
  externalTopicId?: string;
  creatorId: string;
  bloggerName?: string;
  topicDateStr?: string;
  status?: string;
  priority?: string;
  adRiskLevel?: string;
  adReviewStatus?: string;
  opsSkipped?: boolean;
  humanRating?: { grade?: string } | null;
  fuxiData?: {
    date?: string;
    bloggerId?: string;
    bloggerName?: string;
    priority?: string;
    adRiskLevel?: string;
    vbsTotal?: number | null;
  } | null;
}

export interface BloggerTopicGroup<T extends RankableTopic> {
  groupKey: string;
  date: string;
  creatorId: string;
  bloggerName: string;
  topics: T[];
  activeCandidates: T[];
  approvedTopics: T[];
  skippedTopics: T[];
}

export function isTopicApproved(topic: RankableTopic): boolean {
  if (!topic || topic.adReviewStatus === 'excluded') return false;
  const grade = topic.humanRating?.grade;
  return grade === 'good' || grade === 'pass' || topic.status === 'selected';
}

export function isTopicSkippedOrRejected(topic: RankableTopic): boolean {
  if (!topic || isTopicApproved(topic)) return false;
  if (topic.opsSkipped) return true;
  if (topic.adReviewStatus === 'excluded') return true;
  if (topic.humanRating?.grade === 'fail') return true;
  return false;
}

function adCleanlinessRank(topic: RankableTopic): number {
  const level = String(topic.adRiskLevel || topic.fuxiData?.adRiskLevel || 'clean').toLowerCase();
  if (level === 'clean' || level === '') return 0;
  if (level === 'gray_zone') return 1;
  return 2;
}

function priorityRank(topic: RankableTopic): number {
  const p = String(topic.fuxiData?.priority || topic.priority || '').trim().toUpperCase();
  if (p === 'P0') return 0;
  if (p === 'P1') return 1;
  if (p === 'P2') return 2;
  return 3;
}

function vbsScore(topic: RankableTopic): number {
  const raw = topic.fuxiData?.vbsTotal;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : -1;
}

export function compareTopicsDefault<T extends RankableTopic>(a: T, b: T): number {
  const appA = isTopicApproved(a) ? 0 : 1;
  const appB = isTopicApproved(b) ? 0 : 1;
  if (appA !== appB) return appA - appB;

  const skA = isTopicSkippedOrRejected(a) ? 1 : 0;
  const skB = isTopicSkippedOrRejected(b) ? 1 : 0;
  if (skA !== skB) return skA - skB;

  const adA = adCleanlinessRank(a);
  const adB = adCleanlinessRank(b);
  if (adA !== adB) return adA - adB;

  const pA = priorityRank(a);
  const pB = priorityRank(b);
  if (pA !== pB) return pA - pB;

  const vA = vbsScore(a);
  const vB = vbsScore(b);
  if (vA !== vB) return vB - vA;

  return String(a.externalTopicId || a.id).localeCompare(String(b.externalTopicId || b.id));
}

export function rankBloggerTopics<T extends RankableTopic>(topics: T[]): T[] {
  return [...topics].sort(compareTopicsDefault);
}

export function isTop1TopicCode(topic: RankableTopic | null | undefined): boolean {
  const code = String(topic?.externalTopicId || topic?.id || '').trim();
  return /-01$/i.test(code);
}

export function compareTopicsIntrinsic<T extends RankableTopic>(a: T, b: T): number {
  const adA = adCleanlinessRank(a);
  const adB = adCleanlinessRank(b);
  if (adA !== adB) return adA - adB;

  const pA = priorityRank(a);
  const pB = priorityRank(b);
  if (pA !== pB) return pA - pB;

  const vA = vbsScore(a);
  const vB = vbsScore(b);
  if (vA !== vB) return vB - vA;

  return String(a.externalTopicId || a.id).localeCompare(String(b.externalTopicId || b.id));
}

export function resolveGroupTop1TopicId<T extends RankableTopic>(
  groupTopics: T[],
  preGeneratedTopicIds?: Set<string>
): string {
  if (!Array.isArray(groupTopics) || groupTopics.length === 0) return '';
  const explicitTop1 = groupTopics.find((t) => isTop1TopicCode(t));
  if (explicitTop1) return explicitTop1.id;
  if (preGeneratedTopicIds && preGeneratedTopicIds.size > 0) {
    const withPre = [...groupTopics]
      .filter((t) => preGeneratedTopicIds.has(t.id))
      .sort(compareTopicsIntrinsic);
    if (withPre.length > 0) return withPre[0].id;
  }
  const sorted = [...groupTopics].sort(compareTopicsIntrinsic);
  return sorted[0]?.id || '';
}

export function rankTopicsForPicker<T extends RankableTopic>(
  topics: T[],
  preGeneratedTopicIds?: Set<string>
): T[] {
  const hasPre = (t: T) => Boolean(preGeneratedTopicIds?.has(t.id));
  return [...topics].sort((a, b) => {
    const appA = isTopicApproved(a) ? 0 : 1;
    const appB = isTopicApproved(b) ? 0 : 1;
    if (appA !== appB) return appA - appB;

    const skA = isTopicSkippedOrRejected(a) ? 1 : 0;
    const skB = isTopicSkippedOrRejected(b) ? 1 : 0;
    if (skA !== skB) return skA - skB;

    const preA = hasPre(a) ? 0 : 1;
    const preB = hasPre(b) ? 0 : 1;
    if (preA !== preB) return preA - preB;

    const t1A = isTop1TopicCode(a) ? 0 : 1;
    const t1B = isTop1TopicCode(b) ? 0 : 1;
    if (t1A !== t1B) return t1A - t1B;

    return compareTopicsDefault(a, b);
  });
}

export function groupTopicsByBloggerDate<T extends RankableTopic>(
  topics: T[],
  resolveBloggerName?: (topic: T) => string
): Array<BloggerTopicGroup<T>> {
  const map = new Map<string, T[]>();
  for (const t of topics) {
    const date = String(t.fuxiData?.date || t.topicDateStr || '').trim();
    const creatorId = String(t.creatorId || t.fuxiData?.bloggerId || '').trim();
    const key = `${date}::${creatorId}`;
    const list = map.get(key);
    if (list) list.push(t);
    else map.set(key, [t]);
  }

  const groups: Array<BloggerTopicGroup<T>> = [];
  for (const [groupKey, list] of map.entries()) {
    const ranked = rankBloggerTopics(list);
    const first = ranked[0];
    const date = String(first.fuxiData?.date || first.topicDateStr || '').trim();
    const creatorId = String(first.creatorId || first.fuxiData?.bloggerId || '').trim();
    const bloggerName =
      (resolveBloggerName ? resolveBloggerName(first) : '') ||
      first.fuxiData?.bloggerName ||
      first.bloggerName ||
      creatorId;
    groups.push({
      groupKey,
      date,
      creatorId,
      bloggerName,
      topics: ranked,
      activeCandidates: ranked.filter((t) => !isTopicApproved(t) && !isTopicSkippedOrRejected(t)),
      approvedTopics: ranked.filter((t) => isTopicApproved(t)),
      skippedTopics: ranked.filter((t) => !isTopicApproved(t) && isTopicSkippedOrRejected(t)),
    });
  }

  return groups.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    const aFirstId = String(a.topics[0]?.externalTopicId || a.topics[0]?.id || '');
    const bFirstId = String(b.topics[0]?.externalTopicId || b.topics[0]?.id || '');
    return aFirstId.localeCompare(bFirstId);
  });
}
