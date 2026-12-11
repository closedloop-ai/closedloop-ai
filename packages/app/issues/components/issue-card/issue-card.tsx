"use client";

import { PrDescriptionMarkdown } from "@repo/app/branches/components/pr-comment-markdown";
import type { ExternalSyncRelationship } from "@repo/app/shared/components/comments/external-sync-contract";
import { ExternalSyncIndicator } from "@repo/app/shared/components/comments/external-sync-indicator";
import { type IssueParent, IssueParentLine } from "./issue-parent-line";

export function IssueCard({
  body,
  highlights,
  parent,
  sync,
  title,
}: Readonly<{
  body: string;
  highlights?: readonly string[];
  parent?: IssueParent | null;
  sync?: ExternalSyncRelationship | null;
  title: string;
}>) {
  return (
    <article aria-label={title} className="space-y-3">
      {sync ? <ExternalSyncIndicator relationship={sync} /> : null}
      {parent ? <IssueParentLine parent={parent} /> : null}
      <h2 className="font-semibold text-2xl">{title}</h2>
      <div {...{ [ISSUE_BODY_ATTRIBUTE]: "" }}>
        <PrDescriptionMarkdown
          className="text-sm leading-relaxed"
          highlights={highlights}
          text={body}
        />
      </div>
    </article>
  );
}

const ISSUE_BODY_ATTRIBUTE = "data-issue-body";

export function selectedIssueBodyQuote(root: HTMLElement): string | null {
  const selection = globalThis.getSelection?.();
  if (!selection || selection.isCollapsed) {
    return null;
  }
  const { anchorNode, focusNode } = selection;
  const body = issueBodyOf(anchorNode);
  if (!(body && root.contains(body) && issueBodyOf(focusNode) === body)) {
    return null;
  }
  const quote = selection.toString().trim();
  return quote === "" ? null : quote;
}

function issueBodyOf(node: Node | null): Element | null {
  const element =
    node instanceof Element ? node : (node?.parentElement ?? null);
  return element?.closest(`[${ISSUE_BODY_ATTRIBUTE}]`) ?? null;
}
