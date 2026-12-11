"use client";

import { LinkType } from "@repo/api/src/types/artifact";
import type {
  CreateDocumentInput,
  Document,
} from "@repo/api/src/types/document";
import { useCreateArtifactLink } from "@repo/app/documents/hooks/use-artifact-links";
import { useCreateDocument } from "@repo/app/documents/hooks/use-documents";
import { getDocumentRoute } from "@repo/app/documents/lib/document-navigation";
import { formatCreatedArtifactToast } from "@repo/app/shared/components/artifact-creation/creation-copy";
import type { MutationToastOptions } from "@repo/app/shared/query/query-client";
import { toast } from "@repo/design-system/components/ui/sonner";
import { useBoundLink } from "@repo/navigation/use-bound-link";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { createElement, useState } from "react";
import { ISSUE_LINK_FAILURE_MESSAGE } from "../lib/issue-create-failure";

export type IssueCreateHandlers = {
  onCreated: (issue: Document, relationshipsSaved: boolean) => void;
  onError: (error: Error) => void;
};

export function useIssueCreate(toastOptions?: MutationToastOptions) {
  const CreatedIssueLink = useBoundLink();
  const orgPath = useOrgPath();
  const createIssue = useCreateDocument(toastOptions);
  const [pendingLinkIssues] = useState(() => new Map<string, Document>());
  const linkedToastText = (issue: Document, message: string) => {
    const route = getDocumentRoute(issue);
    return route
      ? createElement(
          CreatedIssueLink,
          { className: "underline underline-offset-4", href: orgPath(route) },
          message
        )
      : null;
  };
  const createLink = useCreateArtifactLink({
    onError: (_error, { targetId }) => {
      const issue = pendingLinkIssues.get(targetId);
      if (!issue) {
        return;
      }
      pendingLinkIssues.delete(targetId);
      toast.error(
        linkedToastText(issue, ISSUE_LINK_FAILURE_MESSAGE) ??
          ISSUE_LINK_FAILURE_MESSAGE
      );
    },
  });

  const linkCreated = async (
    issue: Document,
    linkedSourceIds: readonly string[]
  ) => {
    if (linkedSourceIds.length === 0) {
      return true;
    }
    pendingLinkIssues.set(issue.id, issue);
    try {
      await Promise.all(
        linkedSourceIds.map((sourceId) =>
          createLink.mutateAsync({
            linkType: LinkType.Produces,
            sourceId,
            targetId: issue.id,
          })
        )
      );
      return true;
    } catch {
      return false;
    } finally {
      pendingLinkIssues.delete(issue.id);
    }
  };

  return {
    create: (
      input: CreateDocumentInput,
      linkedSourceIds: readonly string[],
      handlers: IssueCreateHandlers
    ) => {
      createIssue.mutate(input, {
        onError: handlers.onError,
        onSuccess: async (issue) => {
          const relationshipsSaved = await linkCreated(issue, linkedSourceIds);
          handlers.onCreated(issue, relationshipsSaved);
        },
      });
    },
    isSubmitting: createIssue.isPending || createLink.isPending,
    announceCreated: (
      issue: Document,
      relationshipsSaved: boolean,
      onSuccess?: (issue: Document) => void
    ) => {
      if (onSuccess) {
        onSuccess(issue);
        return;
      }
      if (relationshipsSaved) {
        const link = linkedToastText(
          issue,
          formatCreatedArtifactToast(issue.slug)
        );
        if (link) {
          toast.success(link);
        }
      }
    },
  };
}
