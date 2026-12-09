import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  NotificationActorKind,
  NotificationCategory,
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import type { NotificationRow } from "@repo/api/src/types/notification-api";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import {
  liveAppShellRoutes,
  organizationUsersFixture,
} from "./live-app-fixtures";

// The live Inbox (`packages/app/inbox/components/inbox-v2-host.tsx`) reads its
// rows and unread count from the Inbox V2 REST API (ISS-14086), so the stories
// answer `GET /notifications`, its unread count and the preferences read
// through the app-core fixture fetch, the way `e2e/helpers/inbox-v2-fixture.ts`
// answers them for the live app. Nothing leaves the browser.

/** What the list read does: answer rows, hang, or fail. */
export type InboxReadState =
  | { kind: "ready"; rows: NotificationRow[] }
  | { kind: "pending" }
  | { kind: "unavailable" };

const NOTIFICATIONS_PATH = "/notifications";
const UNREAD_COUNT_PATH = "/notifications/unread-count";
const PREFERENCES_PATH = "/notifications/preferences";
const FORBIDDEN = 403;

type RowInput = {
  id: string;
  reason: NotificationType;
  minutesAgo: number;
  read: boolean;
  actorId: string;
  actorName: string;
  artifactTitle: string;
  artifactType: ArtifactType;
  payload: NotificationRow["payload"];
};

function row(input: RowInput): NotificationRow {
  const at = new Date(Date.now() - input.minutesAgo * 60_000).toISOString();
  return {
    id: input.id,
    type: input.reason,
    reason: input.reason,
    category:
      input.reason === NotificationType.Mention
        ? NotificationCategory.Direct
        : NotificationCategory.Conversation,
    source: NotificationSource.Native,
    readAt: input.read ? at : null,
    archivedAt: null,
    bookmarkedAt: null,
    createdAt: at,
    lastActivityAt: at,
    noLongerAccessible: false,
    artifact: {
      id: `artifact_${input.id}`,
      type: input.artifactType,
      title: input.artifactTitle,
      slug: null,
      prNumber: null,
      projectId: null,
      project: null,
    },
    threadId: null,
    commentId: null,
    actor: {
      id: input.actorId,
      kind: NotificationActorKind.User,
      name: input.actorName,
    },
    payload: input.payload,
  };
}

/**
 * The rows the Inbox renders for an assignment and a mention, plus an older
 * reply that is already read.
 */
export function inboxRowsFixture(allRead = false): NotificationRow[] {
  return [
    row({
      id: "n_ownership",
      reason: NotificationType.OwnershipChange,
      minutesAgo: 6,
      read: allRead,
      actorId: "user_emma",
      actorName: "Emma Chen",
      artifactTitle: "Fix session transcripts truncating at 2 MB",
      artifactType: ArtifactType.Document,
      payload: { created: true },
    }),
    row({
      id: "n_mention",
      reason: NotificationType.Mention,
      minutesAgo: 55,
      read: allRead,
      actorId: "user_marcus",
      actorName: "Marcus Webb",
      artifactTitle: "Nightly dependency review",
      artifactType: ArtifactType.Document,
      payload: {
        snippet: "can you take a look at the retry loop before we ship?",
      },
    }),
    row({
      id: "n_reply",
      reason: NotificationType.ThreadReply,
      minutesAgo: 420,
      read: true,
      actorId: "user_priya",
      actorName: "Priya Nair",
      artifactTitle: "Settings: members table empty state",
      artifactType: ArtifactType.Document,
      payload: { snippet: "Pushed the empty state, ready for another look." },
    }),
  ];
}

function listRoute(state: InboxReadState): FixtureRoute {
  if (state.kind === "pending") {
    return {
      method: "GET",
      path: NOTIFICATIONS_PATH,
      respond: () => new Promise<never>(() => undefined),
    };
  }
  if (state.kind === "unavailable") {
    return {
      method: "GET",
      path: NOTIFICATIONS_PATH,
      respond: () => null,
      status: FORBIDDEN,
    };
  }
  return {
    method: "GET",
    path: NOTIFICATIONS_PATH,
    respond: () => ({ items: state.rows, nextCursor: null }),
  };
}

function unreadCount(state: InboxReadState): number {
  return state.kind === "ready"
    ? state.rows.filter((item) => item.readAt === null).length
    : 0;
}

/** The app frame's reads plus the Inbox's own, for one list state. */
export function inboxApiRoutes(state: InboxReadState): FixtureRoute[] {
  return [
    listRoute(state),
    {
      method: "GET",
      path: UNREAD_COUNT_PATH,
      respond: () => ({ count: unreadCount(state) }),
    },
    // Every type at its default: the host reads this on mount.
    { method: "GET", path: PREFERENCES_PATH, respond: () => [] },
    ...liveAppShellRoutes,
    { method: "GET", path: "/users", respond: () => organizationUsersFixture },
  ];
}
