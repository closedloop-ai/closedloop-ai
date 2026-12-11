"use client";

import type {
  ComponentResolvedState,
  ComponentVersion,
} from "@repo/api/src/types/agent-component";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/design-system/components/ui/select";
import { FileCodeIcon, HistoryIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { deriveDefinitionAbsence } from "../../lib/definition-absence";
import { coerceHash } from "../../lib/version-label";
import {
  DefinitionHeaderRow,
  DefinitionRevisionEditor,
} from "./definition-revision-editor";

function versionLabel(
  version: ComponentVersion,
  index: number,
  total: number
): string {
  const tag = version.isCurrent ? "Current" : `Rev ${total - index}`;
  return `${tag} · #${coerceHash(version.hash).slice(0, 7)}`;
}

export const FORKED_FROM_LABEL = "Forked from";

const LEGACY_NO_DEFINITION_TITLE = "No definition captured";
const LEGACY_NO_DEFINITION_DESCRIPTION =
  "We haven't captured this component's definition yet.";

export function PromptPanel({
  slug,
  prompt,
  resolvedState,
  truncated,
  versions,
  revisionActions,
}: {
  slug: string;
  prompt: string | null;
  resolvedState: ComponentResolvedState | string | null | undefined;
  truncated: boolean;
  versions: readonly ComponentVersion[];
  revisionActions?: (revision: ComponentVersion) => ReactNode;
}) {
  const currentIndex = Math.max(
    0,
    versions.findIndex((v) => v.isCurrent)
  );
  const [selectedHash, setSelectedHash] = useState<string | null>(
    versions[currentIndex]?.hash ?? null
  );
  const selectedIndex = versions.findIndex((v) => v.hash === selectedHash);
  const activeIndex =
    selectedIndex >= 0 || versions.length === 0 ? selectedIndex : currentIndex;
  const active = activeIndex >= 0 ? versions[activeIndex] : undefined;
  const headingId = useId();
  const body = active?.content ?? prompt;
  const text = body ?? "";
  const hasContent = text.trim().length > 0;
  const honestEmptyStateEnabled = useFeatureFlagEnabledOptional(
    AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY
  );
  const currentVersion = versions.find((v) => v.isCurrent);
  const absence = deriveDefinitionAbsence(
    {
      resolvedState,
      normalizerContractVersion: currentVersion?.normalizerContractVersion,
    },
    typeof active?.content === "string"
  );
  const revisionScoped = versions.length > 1 && active !== undefined;
  const emptyTitle = honestEmptyStateEnabled
    ? absence.title
    : LEGACY_NO_DEFINITION_TITLE;
  let emptyDescription = LEGACY_NO_DEFINITION_DESCRIPTION;
  if (revisionScoped && active) {
    emptyDescription = `${versionLabel(active, activeIndex, versions.length)} has no captured definition.`;
  } else if (honestEmptyStateEnabled) {
    emptyDescription = absence.description;
  }

  const forkedFrom = forkedFromLabel(active, versions);

  const selector =
    versions.length > 1 ? (
      <Select onValueChange={setSelectedHash} value={active?.hash}>
        <SelectTrigger className="h-8 w-[200px]" size="sm">
          <span className="flex items-center gap-1.5">
            <HistoryIcon className="size-3.5 text-muted-foreground" />
            <SelectValue />
          </span>
        </SelectTrigger>
        <SelectContent align="end">
          {versions.map((version, index) => (
            <SelectItem key={version.hash} value={version.hash}>
              {versionLabel(version, index, versions.length)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ) : null;

  return (
    <div className="flex flex-col gap-2.5">
      {active && hasContent ? (
        <DefinitionRevisionEditor
          extraActions={revisionActions?.(active)}
          headingId={headingId}
          key={active.hash}
          onPublished={setSelectedHash}
          revision={active}
          selector={selector}
          slug={slug}
        />
      ) : (
        <>
          <DefinitionHeaderRow headingId={headingId} selector={selector} />
          {hasContent ? (
            <div className="rounded-lg bg-muted/40 py-4 pr-2 pl-4">
              <div className="scrollbar-overlay max-h-96 overflow-auto pr-2">
                <div className="whitespace-pre-wrap text-sm leading-relaxed">
                  {text}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-lg bg-muted/40">
              <EmptyState
                description={emptyDescription}
                icon={FileCodeIcon}
                size="compact"
                title={emptyTitle}
              />
            </div>
          )}
        </>
      )}
      {forkedFrom ? (
        <p className="text-muted-foreground text-xs">{forkedFrom}</p>
      ) : null}
      {truncated ? (
        <p className="text-muted-foreground text-xs">
          This component&rsquo;s revision history is partial.
        </p>
      ) : null}
    </div>
  );
}

function forkedFromLabel(
  revision: ComponentVersion | undefined,
  versions: readonly ComponentVersion[]
): string | null {
  const parentHash = coerceHash(revision?.forkedFromHash);
  if (!parentHash) {
    return null;
  }
  const parentIndex = versions.findIndex(
    (v) => coerceHash(v.hash) === parentHash
  );
  const parent = parentIndex >= 0 ? versions[parentIndex] : undefined;
  const parentLabel = parent
    ? versionLabel(parent, parentIndex, versions.length)
    : `#${parentHash.slice(0, 7)}`;
  return `${FORKED_FROM_LABEL} ${parentLabel}`;
}
