import { Button } from "@repo/design-system/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@repo/design-system/components/ui/drawer";
import { formatUsedLabel } from "../lib/format";
import { selectSessionLimitStaleCaveat } from "../lib/freshness";
import { selectSummaryBars } from "../lib/summary-bars";
import {
  hasAnySessionLimit,
  type SessionLimits,
  type SessionLimitsState,
  SessionLimitsStatus,
} from "../types";
import { SessionLimitsBars } from "./session-limits-bars";
import { SessionLimitsDetail } from "./session-limits-detail";
import { SessionLimitsLoading } from "./session-limits-loading";
import { SessionLimitsStaleNote } from "./session-limits-stale-note";

export type SessionLimitsNavProps = {
  state: SessionLimitsState;
  now?: Date;
  timeZone?: string;
};

export function SessionLimitsNav({
  state,
  now,
  timeZone,
}: SessionLimitsNavProps) {
  if (state.status === SessionLimitsStatus.Loading) {
    return (
      <div className="px-2 pb-1">
        <div className="px-2 py-1.5">
          <SessionLimitsLoading />
        </div>
      </div>
    );
  }
  if (state.status === SessionLimitsStatus.Unavailable) {
    return null;
  }
  if (!hasAnySessionLimit(state.limits)) {
    return null;
  }

  return (
    <div className="px-2 pb-1">
      <SessionLimitsNavReady
        limits={state.limits}
        now={now}
        timeZone={timeZone}
      />
    </div>
  );
}

type SessionLimitsNavReadyProps = {
  limits: SessionLimits;
  now?: Date;
  timeZone?: string;
};

function SessionLimitsNavReady({
  limits,
  now,
  timeZone,
}: SessionLimitsNavReadyProps) {
  return (
    <Drawer>
      <DrawerTrigger
        aria-label={summaryAccessibleName(limits, now, timeZone)}
        className="flex w-full flex-col gap-2 rounded-md px-2 py-1.5 text-left hover:bg-sidebar-accent"
        data-testid="session-limits-nav-trigger"
        type="button"
      >
        <SessionLimitsBars limits={limits} now={now} timeZone={timeZone} />
        <SessionLimitsStaleNote
          fetchedAt={limits.fetchedAt}
          now={now}
          timeZone={timeZone}
        />
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Session limits</DrawerTitle>
          <DrawerDescription>
            How much of your Claude subscription you have used.
          </DrawerDescription>
        </DrawerHeader>
        <div className="px-4">
          <SessionLimitsDetail limits={limits} now={now} timeZone={timeZone} />
        </div>
        <DrawerFooter className="sm:flex-row sm:justify-end">
          <DrawerClose asChild>
            <Button className="sm:w-auto" variant="outline">
              Close
            </Button>
          </DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}

function summaryAccessibleName(
  limits: SessionLimits,
  now: Date | undefined,
  timeZone: string | undefined
): string {
  const parts = selectSummaryBars(limits).map((bar) => {
    const used = formatUsedLabel(bar.limit.utilization) ?? "usage unknown";
    return `${bar.title} ${used}`;
  });
  const caveat = selectSessionLimitStaleCaveat(limits.fetchedAt, now, timeZone);
  if (parts.length === 0) {
    return caveat
      ? `View session limits. ${caveat.label}`
      : "View session limits";
  }
  const summary = `Session limits: ${parts.join(", ")}`;
  return caveat
    ? `${summary}. ${caveat.label}. View details`
    : `${summary}. View details`;
}
