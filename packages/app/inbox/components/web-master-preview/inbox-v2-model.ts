import {
  ArtifactType,
  InboxOrder,
  InboxView,
  Reason,
  type Thread,
  UPDATE_REASONS,
  viewLabels,
} from "./inbox-v2-threads";

export const InboxQueryKey = {
  Order: "order",
  Thread: "thread",
  Types: "types",
  UnreadOnly: "unread",
  View: "view",
} as const;

const TYPE_FILTER_SEPARATOR = ",";
const UNREAD_ONLY_ON = "1";

const MIN_LIST_WIDTH = 320;
const MIN_PREVIEW_WIDTH = 420;
export const DEFAULT_LIST_WIDTH = 430;

export type InboxQueryState = {
  order: InboxOrder;
  selectedId: string | null;
  typeFilters: readonly ArtifactType[];
  unreadOnly: boolean;
  view: InboxView;
};

function toView(value: string | null): InboxView {
  return value && value in viewLabels
    ? (value as InboxView)
    : InboxView.Attention;
}

function toOrder(value: string | null): InboxOrder {
  return value === InboxOrder.Oldest ? InboxOrder.Oldest : InboxOrder.Newest;
}

function toTypeFilters(value: string | null): ArtifactType[] {
  if (!value) {
    return [];
  }
  const known = new Set<string>(Object.values(ArtifactType));
  return value
    .split(TYPE_FILTER_SEPARATOR)
    .filter((entry): entry is ArtifactType => known.has(entry));
}

export function readInboxQueryState(params: URLSearchParams): InboxQueryState {
  return {
    order: toOrder(params.get(InboxQueryKey.Order)),
    selectedId: params.get(InboxQueryKey.Thread),
    typeFilters: toTypeFilters(params.get(InboxQueryKey.Types)),
    unreadOnly: params.get(InboxQueryKey.UnreadOnly) === UNREAD_ONLY_ON,
    view: toView(params.get(InboxQueryKey.View)),
  };
}

export function unreadOnlyParam(unreadOnly: boolean): string | null {
  return unreadOnly ? UNREAD_ONLY_ON : null;
}

export function typeFiltersParam(
  typeFilters: readonly ArtifactType[]
): string | null {
  return typeFilters.length ? typeFilters.join(TYPE_FILTER_SEPARATOR) : null;
}

function threadMatchesView({
  archived,
  bookmarked,
  thread,
  view,
}: {
  archived: boolean;
  bookmarked: boolean;
  thread: Thread;
  view: InboxView;
}): boolean {
  if (view === InboxView.Archive) {
    return archived;
  }
  if (view === InboxView.Bookmarks) {
    return bookmarked;
  }
  if (archived) {
    return false;
  }

  switch (view) {
    case InboxView.Attention:
      return isActionable(thread);
    case InboxView.Owned:
      return !thread.resolved && thread.reasons.includes(Reason.Owner);
    case InboxView.Mentions:
      return !thread.resolved && thread.reasons.includes(Reason.Mention);
    case InboxView.Updates:
      return thread.reasons.some((reason) => UPDATE_REASONS.includes(reason));
    case InboxView.Resolved:
      return thread.resolved;
    default:
      return true;
  }
}

export type VisibleThreadsInput = {
  archivedIds: readonly string[];
  bookmarkedIds: readonly string[];
  order: InboxOrder;
  selectedId: string | null;
  threads: readonly Thread[];
  typeFilters: readonly ArtifactType[];
  unreadOnly: boolean;
  view: InboxView;
};

export function selectVisibleThreads({
  archivedIds,
  bookmarkedIds,
  order,
  selectedId,
  threads,
  typeFilters,
  unreadOnly,
  view,
}: VisibleThreadsInput): Thread[] {
  const archived = new Set(archivedIds);
  const bookmarked = new Set(bookmarkedIds);
  return threads
    .filter((thread) =>
      threadMatchesView({
        archived: archived.has(thread.id),
        bookmarked: bookmarked.has(thread.id),
        thread,
        view,
      })
    )
    .filter(
      (thread) =>
        thread.id === selectedId ||
        ((!unreadOnly || thread.unread) &&
          (typeFilters.length === 0 ||
            typeFilters.includes(thread.artifactType)))
    )
    .sort((a, b) =>
      order === InboxOrder.Newest ? b.sort - a.sort : a.sort - b.sort
    );
}

export function countNeedsAttention(
  threads: readonly Thread[],
  archivedIds: readonly string[]
): number {
  const archived = new Set(archivedIds);
  return threads.filter(
    (thread) => !archived.has(thread.id) && isActionable(thread)
  ).length;
}

export function countArchivedActionable(
  threads: readonly Thread[],
  archivedIds: readonly string[]
): number {
  const archived = new Set(archivedIds);
  return threads.filter(
    (thread) => archived.has(thread.id) && isActionable(thread)
  ).length;
}

export function clampListWidth(width: number, workspaceWidth: number): number {
  if (!(Number.isFinite(width) && Number.isFinite(workspaceWidth))) {
    return MIN_LIST_WIDTH;
  }
  const room = workspaceWidth - MIN_PREVIEW_WIDTH;
  const max = Math.max(MIN_LIST_WIDTH, Math.min(workspaceWidth, room));
  return Math.min(max, Math.max(MIN_LIST_WIDTH, width));
}

export type ThreadPreviewTarget =
  | { kind: "branch"; branchId: string }
  | { kind: "session"; sessionId: string; traceRow: number }
  | {
      kind: "specialized";
      artifactKind: "documents" | "issues-v2" | "prototypes";
      fixtureKey: string;
    };

export function resolveThreadPreview(thread: Thread): ThreadPreviewTarget {
  switch (thread.artifactType) {
    case ArtifactType.Branch:
      return { branchId: thread.previewKey, kind: "branch" };
    case ArtifactType.Session:
      return {
        kind: "session",
        sessionId: thread.previewKey,
        traceRow: thread.previewTraceRow ?? 0,
      };
    case ArtifactType.Prototype:
      return {
        artifactKind: "prototypes",
        fixtureKey: thread.previewKey,
        kind: "specialized",
      };
    case ArtifactType.Issue:
      return {
        artifactKind: "issues-v2",
        fixtureKey: thread.previewKey,
        kind: "specialized",
      };
    default:
      return {
        artifactKind: "documents",
        fixtureKey: thread.previewKey,
        kind: "specialized",
      };
  }
}

export function getPrimaryThreadMessage(thread: Thread, selected: boolean) {
  const own = {
    author: thread.author,
    body: thread.body,
    initials: thread.initials,
    time: thread.time,
    createdAt: thread.createdAt,
  };
  if (selected) {
    return own;
  }
  const mentionReply = thread.replies.find((reply) =>
    CURRENT_USER_MENTION_PATTERN.test(reply.body)
  );
  if (!CURRENT_USER_MENTION_PATTERN.test(thread.body) && mentionReply) {
    return mentionReply;
  }
  return own;
}

const CURRENT_USER_MENTION_PATTERN = /@(?:Ottilie|you)\b/i;

function isActionable(thread: Thread): boolean {
  return (
    !thread.resolved &&
    (thread.reasons.includes(Reason.Owner) ||
      thread.reasons.includes(Reason.Mention))
  );
}
