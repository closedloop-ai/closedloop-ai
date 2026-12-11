"use client";

import { Chip } from "@repo/design-system/components/ui/chip";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import { FolderGit2Icon } from "lucide-react";
import {
  AUTONOMY_TIER_CONFIG,
  autonomyTier,
  HARNESS_CONFIG,
  type SessionRow,
  shortRepoName,
} from "../mock";

export function HarnessChip({ harness }: { harness: SessionRow["harness"] }) {
  return <Chip variant="outline">{HARNESS_CONFIG[harness].label}</Chip>;
}

export function AutonomyCell({ autonomy }: { autonomy: number | null }) {
  if (autonomy == null) {
    return <GridEmptyValue />;
  }
  const config = AUTONOMY_TIER_CONFIG[autonomyTier(autonomy)];
  return (
    <Chip title={`Autonomy score ${autonomy} of 100`} variant={config.variant}>
      {config.label}
    </Chip>
  );
}

export function RepoChip({ repo }: { repo: string | null }) {
  if (repo == null) {
    return <GridEmptyValue />;
  }
  return (
    <Chip className="min-w-0 gap-1" variant="outline">
      <FolderGit2Icon aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{shortRepoName(repo)}</span>
    </Chip>
  );
}

const INITIALS_SPLIT = /[\s-]+/;

export function getInitials(name: string): string {
  const parts = name.split(INITIALS_SPLIT).filter(Boolean);
  if (parts.length === 0) {
    return "?";
  }
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}
