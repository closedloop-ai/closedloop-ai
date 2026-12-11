"use client";

import type { GitHubBranch } from "@repo/api/src/types/github";
import {
  computeSeedKey,
  computeSeedState,
} from "@repo/app/documents/editors/shared/job-repositories/seed-state";
import {
  buildSelection,
  computeIncomplete,
  type JobRepoSelection,
} from "@repo/app/documents/editors/shared/job-repositories/selection";
import {
  RepoSource,
  type ResolvedRepo,
  type UseResolvedJobReposResult,
} from "@repo/app/documents/editors/shared/job-repositories/use-resolved-job-repos";
import { useDefaultBranches } from "@repo/app/github/hooks/use-default-branches";
import type { TeamRepoWithTeamId } from "@repo/app/teams/hooks/use-team-repositories-union";
import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { Checkbox } from "@repo/design-system/components/ui/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/design-system/components/ui/collapsible";
import { Label } from "@repo/design-system/components/ui/label";
import {
  RadioGroup,
  RadioGroupItem,
} from "@repo/design-system/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/design-system/components/ui/select";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  LoaderIcon,
  StarIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useState } from "react";

export type JobRepositoriesSectionProps = {
  resolved: UseResolvedJobReposResult;
  requirePrimary?: boolean;
  onChange: (selection: JobRepoSelection | null) => void;
  onIncompleteChange?: (incomplete: boolean) => void;
  collapseWhenSingleRepo?: boolean;
  disabled?: boolean;
};

const SOURCE_LABELS: Record<RepoSource, string> = {
  [RepoSource.ProjectOverride]: "project override",
  [RepoSource.TeamDefault]: "from team defaults",
  [RepoSource.UserAdded]: "added manually",
};

export function JobRepositoriesSection(
  props: Readonly<JobRepositoriesSectionProps>
) {
  const { resolved } = props;

  if (resolved.isLoading) {
    return (
      <div className="flex items-center gap-2 text-muted-foreground text-sm">
        <LoaderIcon className="h-4 w-4 animate-spin" />
        Loading repositories…
      </div>
    );
  }

  const { primary: seedPrimary, additional: seedAdditional, pool } = resolved;

  if (resolved.poolError) {
    return (
      <Alert variant="error">
        <AlertDescription>{resolved.poolError}</AlertDescription>
      </Alert>
    );
  }

  if (pool.length === 0) {
    return (
      <div className="rounded-md border border-muted bg-muted/20 p-3 text-muted-foreground text-sm">
        No repositories curated on this project's team. Add repositories on the
        team configuration page first.
      </div>
    );
  }

  const seedKey = computeSeedKey(seedPrimary, seedAdditional);

  return (
    <JobRepositoriesSectionInner
      {...props}
      key={seedKey}
      pool={pool}
      seedAdditional={seedAdditional}
      seedPrimary={seedPrimary}
    />
  );
}

type InnerProps = Readonly<JobRepositoriesSectionProps> & {
  pool: TeamRepoWithTeamId[];
  seedPrimary: ResolvedRepo | null;
  seedAdditional: ResolvedRepo[];
};

function JobRepositoriesSectionInner({
  requirePrimary = true,
  onChange,
  onIncompleteChange,
  collapseWhenSingleRepo = true,
  disabled = false,
  pool,
  seedPrimary,
  seedAdditional,
}: InnerProps) {
  const [seed] = useState(() =>
    computeSeedState({ seedPrimary, seedAdditional })
  );

  const [primaryId, setPrimaryId] = useState<string | null>(seed.primaryId);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(seed.ids);
  const [sourceById, setSourceById] = useState<Record<string, RepoSource>>(
    seed.sources
  );
  const [userBranchById, setUserBranchById] = useState<Record<string, string>>(
    {}
  );
  const [isOpen, setIsOpen] = useState(
    collapseWhenSingleRepo ? seed.ids.size > 1 : true
  );

  const selectedPoolIds = useMemo(() => {
    const poolIdSet = new Set(pool.map((r) => r.installationRepositoryId));
    return Array.from(selectedIds).filter((id) => poolIdSet.has(id));
  }, [pool, selectedIds]);

  const { branchByRepoId, branchesByRepoId } = useDefaultBranches({
    repoIds: selectedPoolIds,
  });

  const effectiveBranchByRepoId = useMemo<Record<string, string>>(
    () => ({ ...branchByRepoId, ...userBranchById }),
    [branchByRepoId, userBranchById]
  );

  const emitToParent = useEffectEvent(
    (incomplete: boolean, selection: JobRepoSelection | null) => {
      onIncompleteChange?.(incomplete);
      onChange(selection);
    }
  );

  useEffect(() => {
    const incomplete = computeIncomplete({
      requirePrimary,
      primaryId,
      selectedIds,
      pool,
      branchByRepoId: effectiveBranchByRepoId,
    });
    const selection = incomplete
      ? null
      : buildSelection({
          pool,
          primaryId,
          selectedIds,
          branchByRepoId: effectiveBranchByRepoId,
        });
    emitToParent(incomplete, selection);
  }, [primaryId, selectedIds, pool, effectiveBranchByRepoId, requirePrimary]);

  const handleTogglePrimary = (repoId: string) => {
    if (!sourceById[repoId]) {
      setSourceById((prev) => ({
        ...prev,
        [repoId]: RepoSource.UserAdded,
      }));
    }
    setSelectedIds((prev) => {
      if (prev.has(repoId)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(repoId);
      return next;
    });
    setPrimaryId(repoId);
  };

  const handleToggleSelected = (repoId: string, checked: boolean) => {
    if (checked) {
      if (!sourceById[repoId]) {
        setSourceById((prev) => ({
          ...prev,
          [repoId]: RepoSource.UserAdded,
        }));
      }
      setSelectedIds((prev) => {
        if (prev.has(repoId)) {
          return prev;
        }
        const next = new Set(prev);
        next.add(repoId);
        return next;
      });
      return;
    }
    if (!selectedIds.has(repoId)) {
      return;
    }
    if (selectedIds.size <= 1) {
      return;
    }
    const next = new Set(selectedIds);
    next.delete(repoId);
    setSelectedIds(next);
    if (repoId === primaryId) {
      const promoted = next.values().next().value ?? null;
      setPrimaryId(promoted);
    }
  };

  const handleBranchChange = (repoId: string, branch: string) => {
    setUserBranchById((prev) => ({ ...prev, [repoId]: branch }));
  };

  const incomplete = computeIncomplete({
    requirePrimary,
    primaryId,
    selectedIds,
    pool,
    branchByRepoId: effectiveBranchByRepoId,
  });
  const showLastRepoMessage = selectedIds.size === 1;

  return (
    <Collapsible onOpenChange={setIsOpen} open={isOpen}>
      <CollapsibleTrigger className="flex w-full items-center justify-between rounded-md p-2 font-medium text-sm transition-colors hover:bg-accent">
        <span>Repositories</span>
        {isOpen ? (
          <ChevronUpIcon className="h-4 w-4" />
        ) : (
          <ChevronDownIcon className="h-4 w-4" />
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 pt-2">
        <RadioGroup onValueChange={handleTogglePrimary} value={primaryId ?? ""}>
          <ul className="space-y-2">
            {pool.map((repo) => (
              <RepoRow
                branch={
                  effectiveBranchByRepoId[repo.installationRepositoryId] ?? ""
                }
                branches={branchesByRepoId[repo.installationRepositoryId]}
                disabled={disabled}
                key={repo.installationRepositoryId}
                onBranchChange={handleBranchChange}
                onToggle={handleToggleSelected}
                primaryId={primaryId}
                repo={repo}
                selected={selectedIds.has(repo.installationRepositoryId)}
                source={sourceById[repo.installationRepositoryId]}
              />
            ))}
          </ul>
        </RadioGroup>
        {showLastRepoMessage ? (
          <p className="text-muted-foreground text-xs">
            At least one repository must remain selected.
          </p>
        ) : null}
        {incomplete && requirePrimary && !primaryId ? (
          <p className="text-destructive text-xs">
            Pick a primary repository before launching this job.
          </p>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}

type RepoRowProps = Readonly<{
  repo: TeamRepoWithTeamId;
  selected: boolean;
  primaryId: string | null;
  source: RepoSource | undefined;
  disabled: boolean;
  branch: string;
  branches: GitHubBranch[] | undefined;
  onToggle: (repoId: string, checked: boolean) => void;
  onBranchChange: (repoId: string, branch: string) => void;
}>;

function RepoRow({
  repo,
  selected,
  primaryId,
  source,
  disabled,
  branch,
  branches,
  onToggle,
  onBranchChange,
}: RepoRowProps) {
  const isPrimary = primaryId === repo.installationRepositoryId;
  const checkboxId = `job-repo-select-${repo.installationRepositoryId}`;
  const radioId = `job-repo-primary-${repo.installationRepositoryId}`;
  const branchId = `job-repo-branch-${repo.installationRepositoryId}`;
  return (
    <li
      className={`flex flex-col gap-2 rounded-md border p-2 ${
        isPrimary ? "border-primary/40 bg-primary/5" : ""
      }`}
    >
      <div className="flex items-center gap-3">
        <div className="flex shrink-0 items-center gap-1.5">
          <Checkbox
            aria-label={`Include ${repo.repository.fullName}`}
            checked={selected}
            disabled={disabled}
            id={checkboxId}
            onCheckedChange={(checked) =>
              onToggle(repo.installationRepositoryId, checked === true)
            }
          />
          <Label className="text-muted-foreground text-xs" htmlFor={checkboxId}>
            Include
          </Label>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <RadioGroupItem
            aria-label={`Set ${repo.repository.fullName} as primary`}
            disabled={disabled}
            id={radioId}
            value={repo.installationRepositoryId}
          />
          <Label className="text-muted-foreground text-xs" htmlFor={radioId}>
            Primary
          </Label>
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {isPrimary ? (
            <StarIcon className="h-3.5 w-3.5 shrink-0 fill-primary text-primary" />
          ) : null}
          <span
            className={`min-w-0 flex-1 truncate text-sm ${
              isPrimary ? "font-semibold" : ""
            }`}
            title={repo.repository.fullName}
          >
            {repo.repository.fullName}
          </span>
          {selected && source ? (
            <span className="shrink-0 text-muted-foreground text-xs">
              · {SOURCE_LABELS[source]}
            </span>
          ) : null}
        </div>
      </div>
      {selected ? (
        <RepoBranchSelect
          branch={branch}
          branches={branches}
          disabled={disabled}
          id={branchId}
          onBranchChange={(value) =>
            onBranchChange(repo.installationRepositoryId, value)
          }
          repoFullName={repo.repository.fullName}
        />
      ) : null}
    </li>
  );
}

type RepoBranchSelectProps = Readonly<{
  id: string;
  repoFullName: string;
  branch: string;
  branches: GitHubBranch[] | undefined;
  disabled: boolean;
  onBranchChange: (branch: string) => void;
}>;

function RepoBranchSelect({
  id,
  repoFullName,
  branch,
  branches,
  disabled,
  onBranchChange,
}: RepoBranchSelectProps) {
  const options = useMemo(
    () => buildBranchOptions(branches, branch),
    [branches, branch]
  );
  const isFetching = !branches;
  return (
    <div className="flex items-center gap-2 pl-6">
      <Label className="shrink-0 text-muted-foreground text-xs" htmlFor={id}>
        Branch
      </Label>
      <Select
        disabled={disabled || isFetching || options.length === 0}
        onValueChange={onBranchChange}
        value={branch}
      >
        <SelectTrigger
          aria-label={`Branch for ${repoFullName}`}
          className="h-8 w-full max-w-[280px] text-xs"
          id={id}
        >
          <SelectValue
            placeholder={isFetching ? "Loading…" : "Select a branch"}
          />
        </SelectTrigger>
        <SelectContent>
          {options.map((opt) => (
            <SelectItem key={opt.name} value={opt.name}>
              {opt.name}
              {opt.isDefault ? " (default)" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function buildBranchOptions(
  branches: GitHubBranch[] | undefined,
  current: string
): Array<{ name: string; isDefault: boolean }> {
  const list = branches ?? [];
  const hasCurrent = list.some((b) => b.name === current);
  if (current && !hasCurrent) {
    return [{ name: current, isDefault: false }, ...list];
  }
  return list;
}
