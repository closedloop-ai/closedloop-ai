"use client";

import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useEffect } from "react";
import { readArtifactCommentThreadId } from "../../shared/lib/artifact-comment-href";
import { ARTIFACT_COMMENT_PARAM } from "../../shared/lib/detail-route-params";

export function useInboxThreadLink(threadId: string | null): void {
  const { replace } = useNavigation();
  const path = usePath();
  const inboxPath = useOrgPath()("/inbox");
  const searchParams = useSearchParamsValue();
  const current = readArtifactCommentThreadId(searchParams);
  const query = searchParams.toString();
  const onInbox = path === inboxPath;
  useEffect(() => {
    if (!onInbox || threadId === current) {
      return;
    }
    const params = new URLSearchParams(query);
    if (threadId) {
      params.set(ARTIFACT_COMMENT_PARAM, threadId);
    } else {
      params.delete(ARTIFACT_COMMENT_PARAM);
    }
    const next = params.toString();
    replace(next ? `${path}?${next}` : path, { scroll: false });
  }, [onInbox, threadId, current, path, query, replace]);
}
