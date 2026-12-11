import {
  type ArtifactDetailTab,
  DOCUMENT_DETAIL_TABS_WITH_COMPONENTS,
} from "@repo/app/shared/lib/artifact-detail-tab";
import {
  ARTIFACT_COMMENT_PARAM,
  ARTIFACT_COMMENT_REPLY_PARAM,
  DEFAULT_TAB_PARAM,
} from "@repo/app/shared/lib/detail-route-params";
import type { ReadonlySearchParams } from "@repo/navigation/navigation-adapter";

const MAX_THREAD_ID_CHARS = 512;

export function readArtifactCommentThreadId(
  searchParams: ReadonlySearchParams
): string | null {
  return readCommentIdParam(searchParams, ARTIFACT_COMMENT_PARAM);
}

export function readArtifactCommentReplyId(
  searchParams: ReadonlySearchParams
): string | null {
  return readCommentIdParam(searchParams, ARTIFACT_COMMENT_REPLY_PARAM);
}

export function withArtifactCommentParam({
  path,
  searchParams,
  threadId,
  replyId,
  railTab,
}: Readonly<{
  path: string;
  searchParams: ReadonlySearchParams;
  threadId: string;
  replyId?: string;
  railTab: ArtifactDetailTab;
}>): string {
  const params = new URLSearchParams(searchParams.toString());
  params.set(DEFAULT_TAB_PARAM, railTab);
  params.set(ARTIFACT_COMMENT_PARAM, threadId);
  if (replyId) {
    params.set(ARTIFACT_COMMENT_REPLY_PARAM, replyId);
  } else {
    params.delete(ARTIFACT_COMMENT_REPLY_PARAM);
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function artifactCommentLink({
  artifactPath,
  railTab,
  replyId,
  threadId,
}: Readonly<{
  artifactPath: string;
  railTab: ArtifactDetailTab;
  replyId?: string;
  threadId: string;
}>): string {
  return withArtifactCommentParam({
    path: artifactPath,
    railTab,
    replyId,
    searchParams: EMPTY_SEARCH_PARAMS,
    threadId,
  });
}

export function rootArtifactCommentHref(
  href: string,
  artifactPath: string
): string {
  const queryStart = href.indexOf("?");
  const source = new URLSearchParams(
    queryStart === -1 ? "" : href.slice(queryStart + 1)
  );
  const threadId = readArtifactCommentThreadId(source);
  const railTab = readArtifactDetailTab(source);
  if (!(threadId && railTab)) {
    return artifactPath;
  }
  return artifactCommentLink({
    artifactPath,
    railTab,
    replyId: readArtifactCommentReplyId(source) ?? undefined,
    threadId,
  });
}

function readArtifactDetailTab(
  searchParams: ReadonlySearchParams
): ArtifactDetailTab | null {
  const raw = searchParams.get(DEFAULT_TAB_PARAM);
  return (
    DOCUMENT_DETAIL_TABS_WITH_COMPONENTS.find((tab) => tab === raw) ?? null
  );
}

function readCommentIdParam(
  searchParams: ReadonlySearchParams,
  name: string
): string | null {
  const raw = searchParams.get(name);
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_THREAD_ID_CHARS) {
    return null;
  }
  return trimmed;
}

const EMPTY_SEARCH_PARAMS: ReadonlySearchParams = new URLSearchParams();
