"use client";

import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { cn } from "@repo/design-system/lib/utils";
import {
  CheckCircle2Icon,
  CopyIcon,
  FolderPlusIcon,
  FolderXIcon,
  LockIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  type DirectoryScopeEntry,
  DirectoryScopeList,
  type DirectoryScopeListProps,
} from "./directory-scope-list";

export type PickedDirectory = {
  id: string;
  label: string;
  /**
   * The directory cannot be opened, or its readability could not be
   * determined. On desktop this is `PathReadability.Blocked` or `Unknown`
   * (`apps/desktop/src/main/util/path-readability.ts`), as decided by
   * `checkPathReadableAsync` in `collectors/engine/file-access-probe.ts`.
   */
  unreadable: boolean;
  tccProtected: boolean;
};

export const AddDirectoryOutcome = {
  Added: "added",
  Duplicate: "duplicate",
  Unreadable: "unreadable",
  Protected: "protected",
} as const;
export type AddDirectoryOutcome =
  (typeof AddDirectoryOutcome)[keyof typeof AddDirectoryOutcome];

export const AddDirectoryStatus = {
  Idle: "idle",
  Picking: "picking",
  ...AddDirectoryOutcome,
} as const;
export type AddDirectoryStatus =
  (typeof AddDirectoryStatus)[keyof typeof AddDirectoryStatus];

export type AddDirectoryControlCopy = {
  trigger: string;
  added: string;
  duplicate: string;
  unreadable: string;
  protectedFolder: string;
};

export type AddDirectoryAdapter = {
  pickDirectory: () => Promise<PickedDirectory | null>;
  onAdd: (entry: DirectoryScopeEntry) => void;
  onPickError: (error: unknown) => void;
  copy: AddDirectoryControlCopy;
};

export type DirectoryScopeListWithAddProps = DirectoryScopeListProps & {
  add?: AddDirectoryAdapter;
};

export function DirectoryScopeListWithAdd({
  add,
  className,
  ...listProps
}: DirectoryScopeListWithAddProps) {
  return (
    <div
      className={cn("flex flex-col gap-3", className)}
      data-slot="directory-scope-list-with-add"
    >
      {add ? (
        <AddDirectoryControl
          adapter={add}
          entries={listProps.entries}
          includedIds={listProps.includedIds}
          onIncludedIdsChange={listProps.onIncludedIdsChange}
        />
      ) : null}
      <DirectoryScopeList {...listProps} />
    </div>
  );
}

export function resolveAddDirectoryOutcome(
  picked: PickedDirectory,
  includedIds: readonly string[]
): AddDirectoryOutcome {
  if (picked.tccProtected) {
    return AddDirectoryOutcome.Protected;
  }
  if (isCoveredByInclusion(picked.id, includedIds)) {
    return AddDirectoryOutcome.Duplicate;
  }
  if (picked.unreadable) {
    return AddDirectoryOutcome.Unreadable;
  }
  return AddDirectoryOutcome.Added;
}

const OUTCOME_TREATMENT: Record<
  AddDirectoryOutcome,
  {
    icon: LucideIcon;
    variant: "default" | "warning" | "success";
    copyKey: keyof AddDirectoryControlCopy;
  }
> = {
  [AddDirectoryOutcome.Added]: {
    copyKey: "added",
    icon: CheckCircle2Icon,
    variant: "success",
  },
  [AddDirectoryOutcome.Duplicate]: {
    copyKey: "duplicate",
    icon: CopyIcon,
    variant: "default",
  },
  [AddDirectoryOutcome.Unreadable]: {
    copyKey: "unreadable",
    icon: FolderXIcon,
    variant: "warning",
  },
  [AddDirectoryOutcome.Protected]: {
    copyKey: "protectedFolder",
    icon: LockIcon,
    variant: "warning",
  },
};

function AddDirectoryControl({
  adapter,
  entries,
  includedIds,
  onIncludedIdsChange,
}: {
  adapter: AddDirectoryAdapter;
  entries: readonly DirectoryScopeEntry[];
  includedIds: readonly string[];
  onIncludedIdsChange?: (includedIds: string[]) => void;
}) {
  const { pickDirectory, onAdd, onPickError, copy } = adapter;
  const [status, setStatus] = useState<AddDirectoryStatus>(
    AddDirectoryStatus.Idle
  );
  const [attempt, setAttempt] = useState(0);
  const entriesRef = useRef(entries);
  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);
  const includedIdsRef = useRef(includedIds);
  useEffect(() => {
    includedIdsRef.current = includedIds;
  }, [includedIds]);
  const outcomeBaselineIncludedIds = useRef<readonly string[] | null>(null);
  useEffect(() => {
    const baseline = outcomeBaselineIncludedIds.current;
    if (baseline !== null && !selectsSamePaths(baseline, includedIds)) {
      setStatus(AddDirectoryStatus.Idle);
      outcomeBaselineIncludedIds.current = null;
    }
  }, [includedIds]);

  const pick = async () => {
    setStatus(AddDirectoryStatus.Picking);
    setAttempt((previous) => previous + 1);
    outcomeBaselineIncludedIds.current = null;
    let picked: PickedDirectory | null;
    try {
      picked = await pickDirectory();
    } catch (error) {
      setStatus(AddDirectoryStatus.Idle);
      onPickError(error);
      return;
    }
    if (picked === null) {
      setStatus(AddDirectoryStatus.Idle);
      return;
    }
    const outcome = resolveAddDirectoryOutcome(picked, includedIdsRef.current);
    let baseline: readonly string[] = includedIdsRef.current;
    if (outcome === AddDirectoryOutcome.Added) {
      const listedEntryId = findEntryId(entriesRef.current, picked.id);
      if (listedEntryId === undefined) {
        onAdd({ id: picked.id, label: picked.label, newlyDiscovered: true });
      }
      const nextIncludedIds: string[] = [
        ...includedIdsRef.current,
        listedEntryId ?? picked.id,
      ];
      onIncludedIdsChange?.(nextIncludedIds);
      baseline = nextIncludedIds;
    }
    if (
      outcome === AddDirectoryOutcome.Added ||
      outcome === AddDirectoryOutcome.Duplicate
    ) {
      outcomeBaselineIncludedIds.current = baseline;
    }
    setStatus(outcome);
  };

  return (
    <div
      className="flex flex-col gap-2"
      data-slot="directory-scope-add"
      data-state={status}
    >
      <Button
        className="self-start"
        data-slot="directory-scope-add-trigger"
        disabled={status === AddDirectoryStatus.Picking}
        onClick={pick}
        size="sm"
        type="button"
        variant="outline"
      >
        <FolderPlusIcon aria-hidden="true" />
        {copy.trigger}
      </Button>
      {isOutcome(status) ? (
        <AddDirectoryOutcomeAlert
          copy={copy}
          key={`outcome-${attempt}`}
          outcome={status}
        />
      ) : null}
    </div>
  );
}

function AddDirectoryOutcomeAlert({
  outcome,
  copy,
}: {
  outcome: AddDirectoryOutcome;
  copy: AddDirectoryControlCopy;
}) {
  const { icon: Icon, variant, copyKey } = OUTCOME_TREATMENT[outcome];
  return (
    <Alert
      data-outcome={outcome}
      data-slot="directory-scope-add-outcome"
      variant={variant}
    >
      <Icon
        aria-hidden="true"
        data-slot={`directory-scope-add-${outcome}-icon`}
      />
      <AlertDescription>{copy[copyKey]}</AlertDescription>
    </Alert>
  );
}

function isOutcome(status: AddDirectoryStatus): status is AddDirectoryOutcome {
  return (
    status !== AddDirectoryStatus.Idle && status !== AddDirectoryStatus.Picking
  );
}

function isCoveredByInclusion(
  path: string,
  includedIds: readonly string[]
): boolean {
  const normalized = normalizePath(path);
  return includedIds.some((includedId) => {
    const normalizedIncludedId = normalizePath(includedId);
    return (
      normalized === normalizedIncludedId ||
      normalized.startsWith(`${normalizedIncludedId}/`)
    );
  });
}

function findEntryId(
  entries: readonly DirectoryScopeEntry[],
  id: string
): string | undefined {
  const normalized = normalizePath(id);
  for (const entry of entries) {
    if (normalizePath(entry.id) === normalized) {
      return entry.id;
    }
    if (entry.children !== undefined) {
      const nested = findEntryId(entry.children, id);
      if (nested !== undefined) {
        return nested;
      }
    }
  }
  return undefined;
}

function normalizePath(path: string): string {
  return path.toLowerCase();
}

function selectsSamePaths(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a.map(normalizePath));
  const right = new Set(b.map(normalizePath));
  if (left.size !== right.size) {
    return false;
  }
  for (const path of left) {
    if (!right.has(path)) {
      return false;
    }
  }
  return true;
}
