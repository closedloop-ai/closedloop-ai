"use client";

import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { Button } from "@repo/design-system/components/ui/button";
import { cn } from "@repo/design-system/lib/utils";
import { useEffect, useRef, useState } from "react";
import { ConfirmationDialog } from "./confirmation-dialog";
import { DataSyncLevelPicker } from "./data-sync-level-picker";
import {
  type AutoExcludedDirectory,
  type DirectoryScopeEntry,
  DirectoryScopeList,
  type DirectoryScopeListCopy,
} from "./directory-scope-list";
import {
  POLICY_STATUS,
  PolicyStatusIndicator,
  type PolicyStatusIndicatorProps,
} from "./policy-status-indicator";

export type DataControlsPolicy<L extends DataSyncLevel = DataSyncLevel> = {
  includedIds: readonly string[];
  level: L;
};

export type DataControlsScopeEditorCopy = {
  scopeHeading: string;
  levelHeading: string;
  levelLabel: string;
  unsavedChanges: string;
  saveLabel: string;
  discardLabel: string;
  leaveTitle: string;
  leaveDescription: string;
  leaveStayLabel: string;
  leaveDiscardLabel: string;
};

export type DataControlsLeaveRequest = {
  onLeave: () => void;
  onStay: () => void;
};

export type DataControlsScopeEditorProps<L extends DataSyncLevel> = {
  saved: DataControlsPolicy<L>;
  defaultDraft?: DataControlsPolicy<L>;
  onSave: (draft: DataControlsPolicy<L>) => void;
  onDiscard?: () => void;
  status: PolicyStatusIndicatorProps;
  entries: readonly DirectoryScopeEntry[];
  autoExcluded?: readonly AutoExcludedDirectory[];
  scopeCopy: DirectoryScopeListCopy;
  levels: readonly L[];
  copy: DataControlsScopeEditorCopy;
  leaveRequest?: DataControlsLeaveRequest | null;
  onDirtyChange?: (dirty: boolean) => void;
  defaultExpandedIds?: readonly string[];
  className?: string;
};

export function isSameDataControlsPolicy(
  a: DataControlsPolicy,
  b: DataControlsPolicy
): boolean {
  if (a.level !== b.level || a.includedIds.length !== b.includedIds.length) {
    return false;
  }
  const included = new Set(a.includedIds);
  return b.includedIds.every((id) => included.has(id));
}

export function DataControlsScopeEditor<L extends DataSyncLevel>({
  saved,
  defaultDraft,
  onSave,
  onDiscard,
  status,
  entries,
  autoExcluded,
  scopeCopy,
  levels,
  copy,
  leaveRequest = null,
  onDirtyChange,
  defaultExpandedIds,
  className,
}: DataControlsScopeEditorProps<L>) {
  const [draft, setDraft] = useState<DataControlsPolicy<L>>(
    defaultDraft ?? saved
  );
  const [baseline, setBaseline] = useState<DataControlsPolicy<L>>(saved);
  const [submitted, setSubmitted] = useState<DataControlsPolicy<L> | null>(
    null
  );

  if (!isSameDataControlsPolicy(baseline, saved)) {
    setBaseline(saved);
    if (
      (submitted !== null && isSameDataControlsPolicy(saved, submitted)) ||
      isSameDataControlsPolicy(draft, baseline)
    ) {
      setDraft(saved);
    }
    setSubmitted(null);
  }

  const dirty = !isSameDataControlsPolicy(draft, saved);
  const saving = status.status === POLICY_STATUS.PENDING;
  const locked = saving || status.status === POLICY_STATUS.UNAVAILABLE;

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const leaveRequestRef = useRef(leaveRequest);
  useEffect(() => {
    leaveRequestRef.current = leaveRequest;
  });
  const leavePending = leaveRequest !== null;

  const answeredRef = useRef(false);
  useEffect(() => {
    if (!leavePending) {
      answeredRef.current = false;
    }
  }, [leavePending]);

  useEffect(() => {
    if (leavePending && !dirty && !answeredRef.current) {
      answeredRef.current = true;
      leaveRequestRef.current?.onLeave();
    }
  }, [leavePending, dirty]);

  const edit = (next: Partial<DataControlsPolicy<L>>) => {
    setSubmitted(null);
    setDraft((current) => ({ ...current, ...next }));
  };
  const discard = () => {
    setSubmitted(null);
    setDraft(saved);
    onDiscard?.();
  };

  return (
    <div
      className={cn("flex flex-col gap-6", className)}
      data-dirty={dirty ? "true" : undefined}
      data-testid="data-controls-scope-editor"
    >
      <PolicyStatusIndicator {...status} />
      <section className="flex flex-col gap-2" inert={locked}>
        <p className="font-medium text-sm">{copy.scopeHeading}</p>
        <DirectoryScopeList
          autoExcluded={autoExcluded}
          copy={scopeCopy}
          defaultExpandedIds={defaultExpandedIds}
          entries={entries}
          includedIds={draft.includedIds}
          onIncludedIdsChange={(includedIds) => edit({ includedIds })}
        />
      </section>
      <section className="flex flex-col gap-2">
        <p className="font-medium text-sm">{copy.levelHeading}</p>
        <DataSyncLevelPicker
          disabled={locked}
          label={copy.levelLabel}
          levels={levels}
          onSelect={(level) => edit({ level })}
          selected={draft.level}
        />
      </section>
      <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-3">
        <p
          className="mr-auto text-muted-foreground text-xs empty:hidden"
          data-testid="data-controls-unsaved"
          role="status"
        >
          {dirty ? copy.unsavedChanges : null}
        </p>
        <Button
          disabled={!dirty || saving}
          onClick={discard}
          size="sm"
          type="button"
          variant="outline"
        >
          {copy.discardLabel}
        </Button>
        <Button
          disabled={!dirty || locked}
          onClick={() => {
            setSubmitted(draft);
            onSave(draft);
          }}
          size="sm"
          type="button"
        >
          {copy.saveLabel}
        </Button>
      </div>
      <ConfirmationDialog
        cancelLabel={copy.leaveStayLabel}
        confirmLabel={copy.leaveDiscardLabel}
        description={copy.leaveDescription}
        onConfirm={() => {
          if (answeredRef.current) {
            return;
          }
          answeredRef.current = true;
          discard();
          leaveRequestRef.current?.onLeave();
        }}
        onOpenChange={(open) => {
          if (!(open || answeredRef.current)) {
            answeredRef.current = true;
            leaveRequestRef.current?.onStay();
          }
        }}
        open={leavePending && dirty && !saving}
        title={copy.leaveTitle}
      />
    </div>
  );
}
