"use client";

import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/design-system/components/ui/dialog";
import {
  RadioGroup,
  RadioGroupItem,
} from "@repo/design-system/components/ui/radio-group";
import { type ReactNode, useId } from "react";

export function GitHubSyncConflict({
  open,
  onOpenChange,
  fieldLabel,
  localValue,
  githubValue,
  selectedSide,
  onSideChange,
  onResolve,
  isResolving = false,
  error,
}: GitHubSyncConflictProps) {
  const localId = useId();
  const githubId = useId();
  return (
    <Dialog
      onOpenChange={(next) => {
        if (next || !isResolving) {
          onOpenChange(next);
        }
      }}
      open={open}
    >
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-2xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>Resolve sync conflict</DialogTitle>
          <DialogDescription>{fieldLabel}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-4 overflow-y-auto">
          <RadioGroup
            aria-label="Value to keep"
            className="grid gap-4 sm:grid-cols-2"
            disabled={isResolving}
            onValueChange={(value) => {
              if (
                value === GitHubSyncConflictSide.ClosedLoop ||
                value === GitHubSyncConflictSide.GitHub
              ) {
                onSideChange(value);
              }
            }}
            value={selectedSide ?? ""}
          >
            <label
              className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md border p-3"
              htmlFor={localId}
            >
              <RadioGroupItem
                aria-label="Use ClosedLoop value"
                id={localId}
                value={GitHubSyncConflictSide.ClosedLoop}
              />
              <span className="min-w-0 space-y-2">
                <span className="block font-medium text-sm">ClosedLoop</span>
                <span className="block whitespace-pre-wrap break-words text-sm">
                  {localValue}
                </span>
              </span>
            </label>
            <label
              className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md border p-3"
              htmlFor={githubId}
            >
              <RadioGroupItem
                aria-label="Use GitHub value"
                id={githubId}
                value={GitHubSyncConflictSide.GitHub}
              />
              <span className="min-w-0 space-y-2">
                <span className="block font-medium text-sm">GitHub</span>
                <span className="block whitespace-pre-wrap break-words text-sm">
                  {githubValue}
                </span>
              </span>
            </label>
          </RadioGroup>
          {error ? (
            <Alert variant="error">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </div>
        <DialogFooter className="shrink-0">
          <Button
            disabled={isResolving}
            onClick={() => onOpenChange(false)}
            variant="outline"
          >
            Cancel
          </Button>
          <Button
            aria-busy={isResolving}
            disabled={!selectedSide || isResolving}
            onClick={() => {
              if (selectedSide) {
                onResolve(selectedSide);
              }
            }}
          >
            Resolve conflict
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const GitHubSyncConflictSide = {
  ClosedLoop: "closedloop",
  GitHub: "github",
} as const;
export type GitHubSyncConflictSide =
  (typeof GitHubSyncConflictSide)[keyof typeof GitHubSyncConflictSide];

export type GitHubSyncConflictProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fieldLabel: string;
  localValue: ReactNode;
  githubValue: ReactNode;
  selectedSide: GitHubSyncConflictSide | null;
  onSideChange: (side: GitHubSyncConflictSide) => void;
  onResolve: (side: GitHubSyncConflictSide) => void;
  isResolving?: boolean;
  error?: ReactNode;
};
