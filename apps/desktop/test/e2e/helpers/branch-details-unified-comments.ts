import type { IncomingMessage, ServerResponse } from "node:http";
import { BranchPrCommentKind } from "@repo/api/src/types/branch.ts";
import { CommentSurface } from "@repo/api/src/types/comment.ts";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities.ts";
import type {
  ArtifactCommentsResponse,
  CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto.ts";
import {
  capabilitiesFor,
  githubThread,
  makeComment,
  makeThread,
  NO_PERMISSIONS,
  traceAnchor,
} from "@repo/app/shared/components/comments/comments-pane.fixtures.ts";
import {
  HISTORICAL_COMMENT,
  SESSION_NATIVE_COMMENT,
} from "../../../../../e2e/helpers/branch-details-comprehensive-comments-trace";
import {
  ACTIVE_PR,
  BRANCH_ID,
  HISTORICAL_PR,
  REPOSITORY,
} from "../../../../../e2e/helpers/branch-details-comprehensive-data";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  rejectUnauthorized,
  writeApiResult,
} from "./branch-details-authenticated-cloud";

export const UNIFIED_SESSION_ID = "session-build";

export const PROVIDER_AUTHOR_NAME = "Review User";
export const PROVIDER_REPLY_AUTHOR_NAME = "reply-reviewer";
const ACTIVE_ROOT_BODY = "Review thread root";
const ACTIVE_REPLY_BODY =
  "<sub><sub>P1 Badge</sub></sub> Only the active pull request says this <sup>beta</sup>";

const SESSION_ANCHOR_TEXT = "Seeded substantive tool invocation";

const COLLECTION_PATH = /^\/artifacts\/([^/]+)\/comments$/;

export function providerDiscussionLink(
  pullRequestNumber: number,
  comment = 1
): string {
  return `https://github.com/${REPOSITORY}/pull/${pullRequestNumber}#discussion_r${pullRequestNumber}${comment}`;
}

export function routeUnifiedBranchComments(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const target = COLLECTION_PATH.exec(url.pathname)?.[1];
  if (!target || request.method !== "GET") {
    return false;
  }
  if (
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    rejectUnauthorized(response);
    return true;
  }
  writeApiResult(
    response,
    collection(
      decodeURIComponent(target),
      url.searchParams.get("surface") === CommentSurface.BranchTimeline
    )
  );
  return true;
}

function collection(
  target: string,
  timeline: boolean
): ArtifactCommentsResponse {
  let threads: CommentThreadDto[] = [];
  if (target === BRANCH_ID && !timeline) {
    threads = [
      providerThread(ACTIVE_PR, [
        [PROVIDER_AUTHOR_NAME, ACTIVE_ROOT_BODY],
        [PROVIDER_REPLY_AUTHOR_NAME, ACTIVE_REPLY_BODY],
      ]),
      providerThread(HISTORICAL_PR, [
        [PROVIDER_AUTHOR_NAME, HISTORICAL_COMMENT],
      ]),
    ];
  } else if (target === UNIFIED_SESSION_ID) {
    threads = [
      makeThread({
        anchor: traceAnchor(SESSION_ANCHOR_TEXT, {
          sessionId: UNIFIED_SESSION_ID,
        }),
        artifactId: UNIFIED_SESSION_ID,
        comments: [
          makeComment({
            body: SESSION_NATIVE_COMMENT,
            threadId: "session-native",
          }),
        ],
        id: "session-native",
      }),
    ];
  }
  return {
    artifactId: target,
    capabilities: capabilitiesFor(
      target === BRANCH_ID
        ? CommentPolicyKey.NativeBranch
        : CommentPolicyKey.NativeSession
    ),
    nextCursor: null,
    threads,
  };
}

function providerThread(
  pullRequestNumber: number,
  comments: readonly (readonly [author: string, body: string])[]
): CommentThreadDto {
  const id = `gh-${pullRequestNumber}`;
  return githubThread(id, {
    artifactId: BRANCH_ID,
    comments: comments.map(([author, body], index) =>
      makeComment({
        author: { avatarUrl: null, id: `gh-${author}`, name: author },
        body,
        id: `${id}-${index}`,
        permissions: NO_PERMISSIONS,
        // ISS-14517: each comment's own provenance; the reply is unconfirmed.
        provider: {
          author: {
            avatarUrl: null,
            displayName: null,
            login: author,
            profileUrl: null,
          },
          kind:
            index === 0
              ? BranchPrCommentKind.Review
              : BranchPrCommentKind.ReviewReply,
          linkOut: providerDiscussionLink(pullRequestNumber, index + 1),
          stale: index > 0,
        },
        threadId: id,
      })
    ),
    provider: {
      linkOut: providerDiscussionLink(pullRequestNumber),
      pullRequestNumber,
      repositoryFullName: REPOSITORY,
    },
  });
}
