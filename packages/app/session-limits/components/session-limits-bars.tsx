import { selectSummaryBars } from "../lib/summary-bars";
import type { SessionLimits } from "../types";
import { LimitBar } from "./limit-bar";

export type SessionLimitsBarsProps = {
  limits: SessionLimits;
  now?: Date;
  timeZone?: string;
};

export function SessionLimitsBars({
  limits,
  now,
  timeZone,
}: SessionLimitsBarsProps) {
  const bars = selectSummaryBars(limits);
  if (bars.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2" data-testid="session-limits-bars">
      {bars.map((bar) => (
        <LimitBar
          key={bar.title}
          limit={bar.limit}
          now={now}
          timeZone={timeZone}
          title={bar.title}
        />
      ))}
    </div>
  );
}
