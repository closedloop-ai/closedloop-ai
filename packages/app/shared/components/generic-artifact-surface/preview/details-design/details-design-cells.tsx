"use client";

import type { BasicUser } from "@repo/api/src/types/user";
import { copyToClipboard } from "@repo/app/shared/lib/clipboard-utils";
import { formatDateTimeOrFallback } from "@repo/app/shared/lib/date-utils";
import { getUserDisplayName } from "@repo/app/shared/lib/user-utils";
import {
  CountCell,
  type CountCellProps,
} from "@repo/design-system/components/ui/count-cell";
import { InfoHint } from "@repo/design-system/components/ui/primitives/info-hint";
import type { CountNoun } from "@repo/design-system/lib/count-noun";
import { cn } from "@repo/design-system/lib/utils";
import { CheckIcon, CopyIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import type { DetailsField, DetailsFieldValue } from "./details-design-model";
import { DETAILS_EMPTY_VALUE } from "./details-field-value";
import { useDetailsRowLabel } from "./details-sections";

const SHOW_LESS_LABEL = "Show less";
const ABSOLUTE_HTTP_HREF = /^https?:\/\//i;

export function CellText({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("flex min-w-0 items-center px-1 py-1", className)}>
      {children}
    </span>
  );
}

export function DurationCell({
  evidence,
  text,
}: {
  evidence: string;
  text: string;
}) {
  return (
    <CellText className="flex-wrap gap-x-2">
      <span className="tabular-nums">{text}</span>
      {<span className="text-muted-foreground text-xs">{evidence}</span>}
    </CellText>
  );
}

export type PillItem = { href: string | null; label: string };
const PILL_CLASS = "rounded-full border px-2 py-0.5 font-mono text-xs";

function Pill({ item }: { item: PillItem }) {
  if (!item.href) {
    return (
      <span className={cn(PILL_CLASS, "text-muted-foreground")}>
        {item.label}
      </span>
    );
  }
  const external = ABSOLUTE_HTTP_HREF.test(item.href);
  return (
    <a
      className={cn(PILL_CLASS, "hover:bg-muted")}
      href={item.href}
      {...(external ? { rel: "noreferrer", target: "_blank" } : {})}
    >
      {item.label}
    </a>
  );
}

function overflowName(count: number) {
  const noun = count === 1 ? "linked artifact" : "linked artifacts";
  return `Show ${count.toLocaleString()} more ${noun}`;
}

export function PillsCell({
  items,
  visible = 4,
}: {
  items: readonly PillItem[];
  visible?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const overflow = items.length - visible;
  const shown = expanded ? items : items.slice(0, visible);
  return (
    <CellText className="flex-wrap gap-1.5">
      {shown.map((item) => (
        <Pill item={item} key={item.href ?? item.label} />
      ))}
      {overflow > 0 ? (
        <button
          aria-expanded={expanded}
          aria-label={expanded ? SHOW_LESS_LABEL : overflowName(overflow)}
          className="rounded-full px-2 py-0.5 text-muted-foreground text-xs hover:bg-muted"
          onClick={() => setExpanded((open) => !open)}
          type="button"
        >
          {expanded ? SHOW_LESS_LABEL : `+${overflow.toLocaleString()}`}
        </button>
      ) : null}
    </CellText>
  );
}

export function LinkPillCell({ item }: { item: PillItem }) {
  return <PillsCell items={[item]} />;
}

export function DetailsCountCell({
  count,
  noun,
}: Pick<CountCellProps, "count" | "noun">) {
  return (
    <CellText>
      <CountCell count={count} noun={noun} />
    </CellText>
  );
}

export function DateTimeCell({
  value,
}: {
  value: Date | string | null | undefined;
}) {
  return (
    <CellText>
      <span className="tabular-nums">
        {formatDateTimeOrFallback(value, { fallback: DETAILS_EMPTY_VALUE })}
      </span>
    </CellText>
  );
}

const COPIED_RESET_MS = 2000;

export function CopyCell({
  ariaLabel,
  text,
}: {
  ariaLabel: string;
  text: string;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => setCopied(false), COPIED_RESET_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copiedLabel = ariaLabel.startsWith("Copy ")
    ? `Copied ${ariaLabel.slice(5)}`
    : `${ariaLabel} copied`;
  return (
    <CellText className="gap-1.5">
      <span className="min-w-0 truncate font-mono" title={text}>
        {text}
      </span>
      <button
        aria-label={copied ? copiedLabel : ariaLabel}
        className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        onClick={async () => {
          if (await copyToClipboard(text)) {
            setCopied(true);
          }
        }}
        type="button"
      >
        {copied ? (
          <CheckIcon aria-hidden="true" className="size-3.5" />
        ) : (
          <CopyIcon aria-hidden="true" className="size-3.5" />
        )}
      </button>
    </CellText>
  );
}

export function personValue(
  user: BasicUser | null | undefined
): DetailsFieldValue {
  return user
    ? {
        avatarUrl: user.avatarUrl ?? undefined,
        choices: [],
        kind: "person",
        name: getUserDisplayName(user),
      }
    : { kind: "text", text: "" };
}

export function copyValue(
  label: string,
  text: string | null | undefined
): DetailsFieldValue {
  return {
    kind: "custom",
    empty: !text,
    render: () => (
      <CopyCell ariaLabel={`Copy ${label.toLowerCase()}`} text={text ?? ""} />
    ),
  };
}

export function dateTimeValue(
  value: Date | string | null | undefined
): DetailsFieldValue {
  return {
    kind: "custom",
    empty: value == null,
    render: () => <DateTimeCell value={value} />,
  };
}

export function countValue(
  count: number | null | undefined,
  noun: CountNoun
): DetailsFieldValue {
  return {
    kind: "custom",
    empty: count == null,
    render: () => <DetailsCountCell count={count} noun={noun} />,
  };
}

export function PartialValueCell({
  disclosure,
  mono,
  row,
  text,
}: {
  disclosure: string;
  mono?: boolean;
  row: Pick<DetailsField, "label">;
  text: string;
}) {
  const label = useDetailsRowLabel(row);
  return (
    <CellText className="gap-1.5">
      <span
        className={cn("min-w-0 truncate", mono && "font-mono")}
        title={text}
      >
        {text}*
      </span>
      <InfoHint
        align="start"
        contentClassName="w-60 p-3 text-xs"
        label={`About ${label}`}
      >
        <p className="text-muted-foreground text-xs">{disclosure}</p>
      </InfoHint>
    </CellText>
  );
}
