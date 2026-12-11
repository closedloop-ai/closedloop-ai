"use client";

import {
  type SessionLinkedEntityChip,
  sessionLinkedChipsTrackTestId,
} from "@repo/app/agents/lib/session-linked-entity-chips";
import { Chip } from "@repo/design-system/components/ui/chip";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { useContainerWidth } from "@repo/design-system/hooks/use-container-width";
import { Link } from "@repo/navigation/link";
import type { ReactNode } from "react";
import {
  chipOverflowAriaLabel,
  DS_CHIP_FIT_GEOMETRY,
  resolveVisibleQualifierCount,
  UNMEASURED_CHIP_CELL_WIDTH_PX,
} from "../../lib/session-qualifier-fit";

const CAPPED_TRACK = "flex min-w-0 items-center gap-1 overflow-hidden";

const UNCAPPED_TRACK = "flex min-w-0 flex-wrap items-center gap-1";

export function SessionLinkedChipsCell({
  chips,
  icon,
  overflowNoun,
  testId,
  uncapped = false,
}: Readonly<{
  chips: readonly SessionLinkedEntityChip[];
  icon?: ReactNode;
  overflowNoun: string;
  testId: string;
  uncapped?: boolean;
}>) {
  const { ref, width, measured } = useContainerWidth<HTMLSpanElement>();
  const visibleCount = uncapped
    ? chips.length
    : resolveVisibleQualifierCount(
        chips.map((chip) => chip.label),
        measured ? width : UNMEASURED_CHIP_CELL_WIDTH_PX,
        DS_CHIP_FIT_GEOMETRY
      );
  const visible = chips.slice(0, visibleCount);
  const overflow = chips.slice(visibleCount);
  return (
    <span
      className={uncapped ? UNCAPPED_TRACK : CAPPED_TRACK}
      data-testid={sessionLinkedChipsTrackTestId(testId)}
      ref={ref}
    >
      {visible.map((chip) => (
        <LinkedEntityChip chip={chip} icon={icon} key={chip.key} />
      ))}
      {overflow.length > 0 ? (
        <Popover>
          <PopoverTrigger asChild>
            <button
              aria-label={chipOverflowAriaLabel(
                overflow.map((one) => one.label),
                overflowNoun
              )}
              className="shrink-0"
              data-testid={testId}
              type="button"
            >
              <Chip variant="muted">{`+${overflow.length}`}</Chip>
            </button>
          </PopoverTrigger>

          <PopoverContent
            align="start"
            className="max-h-(--radix-popover-content-available-height) w-auto max-w-xs overflow-y-auto p-2"
          >
            <ul className="flex flex-col items-start gap-1">
              {overflow.map((chip) => (
                <li key={chip.key}>
                  <LinkedEntityChip chip={chip} icon={icon} />
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      ) : null}
    </span>
  );
}

function LinkedEntityChip({
  chip,
  icon,
}: Readonly<{ chip: SessionLinkedEntityChip; icon?: ReactNode }>) {
  const disclosure = chip.title ?? chip.label;
  const body = (
    <>
      {icon}
      <span className="truncate">{chip.label}</span>
    </>
  );
  const pill = chip.href ? (
    <Chip asChild interactive variant="outline">
      <Link
        aria-label={chip.title ? `${chip.label}: ${chip.title}` : undefined}
        href={chip.href}
      >
        {body}
      </Link>
    </Chip>
  ) : (
    <Chip variant="muted">{body}</Chip>
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>{pill}</TooltipTrigger>
      <TooltipContent>{disclosure}</TooltipContent>
    </Tooltip>
  );
}
