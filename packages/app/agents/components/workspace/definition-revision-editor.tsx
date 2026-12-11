"use client";

import type { ComponentVersion } from "@repo/api/src/types/agent-component";
import { DiscardDraftConfirmCopy } from "@repo/app/documents/components/discard-draft-confirm-dialog";
import { PublishVersionButton } from "@repo/app/documents/components/version-actions-toolbar";
import { VERSION_PUBLISHED_TOAST } from "@repo/app/documents/lib/version-publish-copy";
import { FOCUS_WITHIN_RING_CLASS } from "@repo/app/shared/lib/focus-within-ring";
import { Button } from "@repo/design-system/components/ui/button";
import { toast } from "@repo/design-system/components/ui/sonner";
import { Textarea } from "@repo/design-system/components/ui/textarea";
import { cn } from "@repo/design-system/lib/utils";
import { type ReactNode, useState } from "react";
import { useCreateAgentComponentRevision } from "../../hooks/use-create-agent-component-revision";

export function DefinitionHeaderRow({
  headingId,
  selector,
  actions,
}: {
  headingId: string;
  selector: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <h2 className="font-semibold text-lg tracking-tight" id={headingId}>
        Definition
      </h2>
      {selector || actions ? (
        <div className="flex items-center gap-2">
          {selector}
          {actions}
        </div>
      ) : null}
    </div>
  );
}

export function DefinitionRevisionEditor({
  slug,
  revision,
  headingId,
  selector,
  onPublished,
  extraActions,
}: {
  slug: string;
  revision: ComponentVersion;
  headingId: string;
  selector: ReactNode;
  onPublished: (hash: string) => void;
  extraActions?: ReactNode;
}) {
  const [draft, setDraft] = useState(revision.content);
  const publish = useCreateAgentComponentRevision(slug);
  const hasUnsavedChanges = draft !== revision.content;
  const canPublish = hasUnsavedChanges && draft.trim().length > 0;

  const handlePublish = () => {
    publish.mutate(
      { content: draft, forkedFromHash: revision.hash },
      {
        onSuccess: ({ hash }) => {
          toast.success(VERSION_PUBLISHED_TOAST);
          setDraft(revision.content);
          onPublished(hash);
        },
      }
    );
  };

  return (
    <>
      <DefinitionHeaderRow
        actions={
          <>
            {extraActions}
            <Button
              disabled={!hasUnsavedChanges || publish.isPending}
              onClick={() => setDraft(revision.content)}
              size="sm"
              variant="outline"
            >
              {DiscardDraftConfirmCopy.confirm}
            </Button>
            <PublishVersionButton
              hasUnsavedChanges={canPublish}
              isSaving={publish.isPending}
              onSaveVersion={handlePublish}
            />
          </>
        }
        headingId={headingId}
        selector={selector}
      />
      <div
        className={cn(
          "rounded-lg bg-muted/40 py-4 pr-2 pl-4",
          FOCUS_WITHIN_RING_CLASS
        )}
      >
        <Textarea
          aria-labelledby={headingId}
          className="scrollbar-overlay max-h-96 min-h-0 resize-none rounded-none border-0 bg-transparent p-0 pr-2 text-sm leading-relaxed shadow-none focus-visible:ring-0 dark:bg-transparent"
          onChange={(event) => setDraft(event.target.value)}
          readOnly={publish.isPending}
          spellCheck={false}
          value={draft}
        />
      </div>
    </>
  );
}
