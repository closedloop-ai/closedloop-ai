"use client";

import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { Button } from "@repo/design-system/components/ui/button";
import { useEffect, useRef, useState } from "react";
import {
  type DataControlsLeaveRequest,
  type DataControlsPolicy,
  DataControlsScopeEditor,
  type DataControlsScopeEditorCopy,
} from "./data-controls-scope-editor";
import type {
  AutoExcludedDirectory,
  DirectoryScopeEntry,
  DirectoryScopeListCopy,
} from "./directory-scope-list";
import { POLICY_STATUS, type PolicyStatus } from "./policy-status-indicator";

export const FIXTURE_SAVE_OUTCOME = {
  SUCCEED: "succeed",
  FAIL: "fail",
  HOLD: "hold",
} as const;

export type FixtureSaveOutcome =
  (typeof FIXTURE_SAVE_OUTCOME)[keyof typeof FIXTURE_SAVE_OUTCOME];

export type DataControlsScopeEditorFixtureHostProps = {
  initialSaved: DataControlsPolicy;
  initialDraft?: DataControlsPolicy;
  unavailable?: boolean;
  saveOutcome: FixtureSaveOutcome;
  saveDelayMs: number;
  entries: readonly DirectoryScopeEntry[];
  autoExcluded?: readonly AutoExcludedDirectory[];
  levels: readonly DataSyncLevel[];
  defaultExpandedIds?: readonly string[];
  copy: DataControlsScopeEditorCopy;
  scopeCopy: DirectoryScopeListCopy;
  statusLabels: Record<PolicyStatus, string>;
  retryLabel: string;
  leaveLabel: string;
  onSave: (draft: DataControlsPolicy) => void;
  onDiscard?: () => void;
  onLeave: () => void;
  onStay: () => void;
};

export function DataControlsScopeEditorFixtureHost({
  initialSaved,
  initialDraft,
  unavailable = false,
  saveOutcome,
  saveDelayMs,
  statusLabels,
  retryLabel,
  leaveLabel,
  onSave,
  onDiscard,
  onLeave,
  onStay,
  ...editorProps
}: DataControlsScopeEditorFixtureHostProps) {
  const [saved, setSaved] = useState(initialSaved);
  const [status, setStatus] = useState<PolicyStatus>(
    unavailable ? POLICY_STATUS.UNAVAILABLE : POLICY_STATUS.ACTIVE
  );
  const [leaveRequest, setLeaveRequest] =
    useState<DataControlsLeaveRequest | null>(null);
  const stashed = useRef<DataControlsPolicy | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
      }
    },
    []
  );

  const write = (draft: DataControlsPolicy) => {
    onSave(draft);
    stashed.current = draft;
    setStatus(POLICY_STATUS.PENDING);
    if (saveOutcome === FIXTURE_SAVE_OUTCOME.HOLD) {
      return;
    }
    timer.current = setTimeout(() => {
      if (saveOutcome === FIXTURE_SAVE_OUTCOME.SUCCEED) {
        setSaved(draft);
        setStatus(POLICY_STATUS.ACTIVE);
      } else {
        setStatus(POLICY_STATUS.FAILED);
      }
    }, saveDelayMs);
  };

  return (
    <div className="flex flex-col gap-4">
      <DataControlsScopeEditor
        {...editorProps}
        defaultDraft={initialDraft}
        leaveRequest={leaveRequest}
        onDiscard={() => {
          onDiscard?.();
          stashed.current = null;
          setStatus((current) =>
            current === POLICY_STATUS.FAILED ? POLICY_STATUS.ACTIVE : current
          );
        }}
        onSave={write}
        saved={saved}
        status={
          status === POLICY_STATUS.FAILED
            ? {
                status,
                label: statusLabels[status],
                retryLabel,
                onRetry: () => {
                  if (stashed.current) {
                    write(stashed.current);
                  }
                },
              }
            : { status, label: statusLabels[status] }
        }
      />
      <Button
        className="self-start"
        onClick={() =>
          setLeaveRequest({
            onLeave: () => {
              onLeave();
              setLeaveRequest(null);
            },
            onStay: () => {
              onStay();
              setLeaveRequest(null);
            },
          })
        }
        size="sm"
        type="button"
        variant="link"
      >
        {leaveLabel}
      </Button>
    </div>
  );
}
