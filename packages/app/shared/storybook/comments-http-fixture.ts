import type { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import {
  type CommentThreadDto,
  type CreateCommentThreadRequest,
  createCommentThreadRequestSchema,
  type ReplyToCommentThreadRequest,
  replyToCommentThreadRequestSchema,
} from "@repo/api/src/types/comment-thread-dto";
import {
  capabilitiesFor,
  makeComment,
  makeThread,
} from "../components/comments/comments-pane.fixtures";
import type { FixtureRoute } from "./fixture-fetch";

export function createCommentsHttpFixture(
  artifactForTarget: Readonly<
    Record<string, { artifactId: string; policyKey: CommentPolicyKey }>
  >
) {
  const targets = new Map(Object.entries(artifactForTarget));
  const policies = new Map(
    Object.values(artifactForTarget).map(({ artifactId, policyKey }) => [
      artifactId,
      policyKey,
    ])
  );
  const threadsByArtifact = new Map<string, CommentThreadDto[]>();
  const creates: CreateCommentThreadRequest[] = [];
  const replies: ReplyToCommentThreadRequest[] = [];
  const postedArtifactIds: string[] = [];
  const replyThreadIds: string[] = [];
  const reads: string[] = [];
  const routes: FixtureRoute[] = [
    {
      method: "GET",
      path: "/artifacts/*",
      respond: ({ pathname, searchParams }) => {
        const targetId = decodeURIComponent(pathname.split("/")[2] ?? "");
        reads.push(targetId);
        const target = targets.get(targetId);
        if (!target) {
          throw new Error(`Unexpected comments collection: ${targetId}`);
        }
        const { artifactId, policyKey } = target;
        const surface = searchParams.get("surface");
        return {
          artifactId,
          capabilities: capabilitiesFor(policyKey),
          nextCursor: null,
          threads: (threadsByArtifact.get(artifactId) ?? []).filter(
            (thread) => !surface || thread.surface === surface
          ),
        };
      },
    },
    {
      method: "POST",
      path: "/artifacts/*",
      respond: ({ body, pathname }) => {
        const request = createCommentThreadRequestSchema.parse(body);
        const artifactId = decodeURIComponent(pathname.split("/")[2] ?? "");
        const policyKey = policies.get(artifactId);
        if (!policyKey) {
          throw new Error(`Unexpected comments artifact: ${artifactId}`);
        }
        const capabilities = capabilitiesFor(policyKey);
        const permissions = {
          canDelete: capabilities.delete,
          canEdit: capabilities.edit,
          canReopen: capabilities.reopen,
          canResolve: capabilities.resolve,
          canRetrySync: capabilities.retrySync,
        };
        creates.push(request);
        postedArtifactIds.push(artifactId);
        const id = `thread-${creates.length}`;
        const thread = makeThread({
          anchor: request.anchor,
          artifactId,
          permissions,
          ...(request.surface ? { surface: request.surface } : {}),
          comments: [
            makeComment({ body: request.body, permissions, threadId: id }),
          ],
          id,
        });
        const held = threadsByArtifact.get(artifactId) ?? [];
        threadsByArtifact.set(artifactId, [...held, thread]);
        return thread;
      },
    },
    {
      method: "POST",
      path: "/comments/threads/*",
      respond: ({ body, pathname }) => {
        const request = replyToCommentThreadRequestSchema.parse(body);
        const threadId = decodeURIComponent(pathname.split("/")[3] ?? "");
        replies.push(request);
        replyThreadIds.push(threadId);
        for (const [artifactId, threads] of threadsByArtifact) {
          const index = threads.findIndex((thread) => thread.id === threadId);
          const thread = threads[index];
          if (!thread) {
            continue;
          }
          const updated = {
            ...thread,
            revision: thread.revision + 1,
            comments: [
              ...thread.comments,
              makeComment({ body: request.body, threadId }),
            ],
          };
          const updatedThreads = [...threads];
          updatedThreads[index] = updated;
          threadsByArtifact.set(artifactId, updatedThreads);
          return updated;
        }
        throw new Error(`Missing thread to reply to: ${threadId}`);
      },
    },
  ];
  return {
    creates,
    postedArtifactIds,
    reads,
    replies,
    replyThreadIds,
    routes,
    threadsByArtifact,
  };
}
