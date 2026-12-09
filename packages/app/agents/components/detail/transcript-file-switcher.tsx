"use client";

import type { SyncedAgentSessionAgent } from "@repo/api/src/types/agent-session";
import type { TranscriptAvailabilitySummary } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import {
  CHIP_FOCUS_RING_CLASS,
  Chip,
} from "@repo/design-system/components/ui/chip";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/design-system/components/ui/collapsible";
import { ToneLabel } from "@repo/design-system/components/ui/tone-label";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import { ChevronDownIcon } from "lucide-react";
import { useMemo, useState } from "react";
import {
  MAIN_TRANSCRIPT_FILE_KEY,
  transcriptFileLabel,
} from "../../lib/session-transcript-href";
import {
  buildSubagentTranscriptLabels,
  buildSubagentTranscriptSummary,
  hasUnreadableSubagentTranscripts,
  type SubagentTranscriptSummary,
  shouldShowSubagentFileCount,
  subagentTranscriptReconciliation,
} from "../../lib/subagent-transcripts";

const TRIGGER_CLASS = cn(
  "flex w-fit items-center gap-1.5 rounded-md border border-transparent px-2 py-1.5 text-left",
  "touch:min-h-tap-min hover:bg-accent hover:text-accent-foreground",
  "transition-colors",
  CHIP_FOCUS_RING_CLASS
);

export type TranscriptFileSwitcherProps = {
  activeFileKey: string;
  buildHref?: (fileKey: string) => string;
  files: TranscriptAvailabilitySummary[] | undefined;
  subagentCount: number | null;
  agents?: readonly SyncedAgentSessionAgent[];
};

export function TranscriptFileSwitcher({
  activeFileKey,
  agents,
  buildHref,
  files,
  subagentCount,
}: TranscriptFileSwitcherProps) {
  const [isOpen, setIsOpen] = useState(false);
  const labels = useMemo(
    () => buildSubagentTranscriptLabels({ files: files ?? [], agents }),
    [files, agents]
  );
  const summary = useMemo(
    () =>
      buildSubagentTranscriptSummary({
        files,
        labels,
        reportedSubagentCount: subagentCount,
      }),
    [files, labels, subagentCount]
  );

  if (!(buildHref && files) || files.length <= 1) {
    return null;
  }

  const activeSidechain =
    activeFileKey === MAIN_TRANSCRIPT_FILE_KEY
      ? undefined
      : summary.subagentFiles.find((file) => file.fileKey === activeFileKey);
  const inlineFiles = summary.shouldCollapse
    ? [
        ...summary.mainFiles,
        ...summary.otherFiles,
        ...(activeSidechain ? [activeSidechain] : []),
      ]
    : [...summary.mainFiles, ...summary.otherFiles, ...summary.subagentFiles];

  const chipRow = (
    <div className="flex flex-wrap items-center gap-1">
      {inlineFiles.map((file) => (
        <TranscriptFileChip
          activeFileKey={activeFileKey}
          buildHref={buildHref}
          file={file}
          key={file.fileKey}
          label={labels.get(file.fileKey)}
          presentationOnly={isOpen && file.fileKey === activeSidechain?.fileKey}
        />
      ))}
    </div>
  );

  if (!summary.shouldCollapse) {
    return (
      <div className="mb-3 space-y-1.5">
        {chipRow}
        <SubagentReconciliationCaption summary={summary} />
      </div>
    );
  }

  return (
    <Collapsible className="mb-3" onOpenChange={setIsOpen} open={isOpen}>
      {chipRow}
      <CollapsibleTrigger className={cn("mt-1.5", TRIGGER_CLASS)}>
        <SwitcherTriggerLabel summary={summary} />
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            isOpen && "rotate-180"
          )}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-1.5">
        <div className="flex max-h-40 flex-wrap items-center gap-1 overflow-y-auto">
          {summary.subagentFiles.map((file) => (
            <TranscriptFileChip
              activeFileKey={activeFileKey}
              buildHref={buildHref}
              file={file}
              key={file.fileKey}
              label={labels.get(file.fileKey)}
            />
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function SwitcherTriggerLabel({
  summary,
}: {
  summary: SubagentTranscriptSummary;
}) {
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
      <span className="font-medium text-sm">
        {shouldShowSubagentFileCount(summary)
          ? `Subagent transcripts (${summary.subagentFiles.length})`
          : "Subagent transcripts"}
      </span>
      <SubagentReconciliationCaption summary={summary} />
    </span>
  );
}

function SubagentReconciliationCaption({
  summary,
}: {
  summary: SubagentTranscriptSummary;
}) {
  const caption = subagentTranscriptReconciliation(summary);
  if (!caption) {
    return null;
  }
  return (
    <ToneLabel
      className="text-clip whitespace-normal"
      variant={hasUnreadableSubagentTranscripts(summary) ? "warning" : "muted"}
    >
      {caption}
    </ToneLabel>
  );
}

function TranscriptFileChip({
  activeFileKey,
  buildHref,
  file,
  label,
  presentationOnly,
}: {
  activeFileKey: string;
  buildHref: (fileKey: string) => string;
  file: TranscriptAvailabilitySummary;
  label?: string;
  presentationOnly?: boolean;
}) {
  const isActive = file.fileKey === activeFileKey;
  const text = label ?? transcriptFileLabel(file.fileKey);
  const variant = resolveChipVariant({
    availability: file.availability,
    isActive,
  });

  if (isUnreachableTranscript(file.availability)) {
    return (
      <Chip aria-hidden={presentationOnly} variant={variant}>
        {text}
        <span className="text-xs opacity-80">· unavailable</span>
      </Chip>
    );
  }

  return (
    <Chip asChild interactive variant={variant}>
      <Link
        aria-current={isActive && !presentationOnly ? "page" : undefined}
        aria-hidden={presentationOnly}
        className="touch:min-h-tap-min"
        href={buildHref(file.fileKey)}
        tabIndex={presentationOnly ? -1 : undefined}
      >
        {text}
        {file.availability === TranscriptAvailability.UploadPending ? (
          <span className="text-xs opacity-80">· uploading</span>
        ) : null}
      </Link>
    </Chip>
  );
}

function isUnreachableTranscript(
  availability: TranscriptAvailability
): boolean {
  return !(
    availability === TranscriptAvailability.Available ||
    availability === TranscriptAvailability.Stale ||
    availability === TranscriptAvailability.UploadPending
  );
}

function resolveChipVariant({
  availability,
  isActive,
}: {
  availability: TranscriptAvailability;
  isActive: boolean;
}): "default" | "warning" | "muted" {
  if (isActive) {
    return "default";
  }
  return isUnreachableTranscript(availability) ? "warning" : "muted";
}
