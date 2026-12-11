"use client";

import type { UserProfileStanding } from "@repo/api/src/types/user";
import { Alert, AlertTitle } from "@repo/design-system/components/ui/alert";
import { Card, CardContent } from "@repo/design-system/components/ui/card";
import { FlameIcon } from "lucide-react";

type StandingSectionProps = {
  standing: UserProfileStanding | null;
  isLoading: boolean;
  isError: boolean;
};

export function StandingSection({
  standing,
  isLoading,
  isError,
}: StandingSectionProps) {
  if (isLoading) {
    return null;
  }

  if (isError) {
    return (
      <StandingShell>
        <Alert variant="error">
          <AlertTitle>Couldn't load standing</AlertTitle>
        </Alert>
      </StandingShell>
    );
  }

  if (!standing?.streak) {
    return null;
  }

  return (
    <StandingShell>
      <div className="max-w-sm">
        <StreakTile
          bestDays={standing.streak.bestDays}
          currentDays={standing.streak.currentDays}
        />
      </div>
    </StandingShell>
  );
}

function StandingShell({ children }: { children: React.ReactNode }) {
  return (
    <section aria-labelledby="standing-heading" className="space-y-4">
      <h2
        className="font-semibold text-lg tracking-tight"
        id="standing-heading"
      >
        Standing
      </h2>
      {children}
    </section>
  );
}

function StreakTile({
  currentDays,
  bestDays,
}: {
  currentDays: number;
  bestDays: number;
}) {
  const hasLiveStreak = currentDays > 0;
  const { eyebrow, leadValue, leadNoun, support } = hasLiveStreak
    ? {
        eyebrow: "Current streak",
        leadValue: currentDays,
        leadNoun: currentDays === 1 ? "day" : "days",
        support: `Personal best ${bestDays.toLocaleString()} ${
          bestDays === 1 ? "day" : "days"
        }`,
      }
    : {
        eyebrow: "Personal best",
        leadValue: bestDays,
        leadNoun: bestDays === 1 ? "day" : "days",
        support: "No active streak right now",
      };
  return (
    <Card>
      <CardContent className="flex items-center gap-2 px-4 py-4 sm:px-6">
        <div className="min-w-0 space-y-1">
          <p className="flex items-center gap-1.5 font-semibold text-muted-foreground text-xs uppercase tracking-[0.12em]">
            <FlameIcon
              aria-hidden="true"
              className="size-3.5 text-destructive"
            />
            {eyebrow}
          </p>
          <p className="flex items-baseline gap-1.5 font-semibold text-3xl tracking-tight">
            {leadValue.toLocaleString()}
            <span className="font-medium text-muted-foreground text-sm">
              {leadNoun}
            </span>
          </p>
          <p className="text-muted-foreground text-sm">{support}</p>
        </div>
      </CardContent>
    </Card>
  );
}
