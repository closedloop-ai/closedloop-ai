"use client";

import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { Loader2Icon, MonitorIcon, RefreshCwIcon } from "lucide-react";

export const DesktopRecheckPhase = {
  Idle: "idle",
  Checking: "checking",
  StillAbsent: "still-absent",
} as const;
export type DesktopRecheckPhase =
  (typeof DesktopRecheckPhase)[keyof typeof DesktopRecheckPhase];

export function DesktopUndetectedNotice({
  detectionExhausted,
  latestVersion,
  onRecheck,
  phase,
  runningVersion,
}: {
  readonly detectionExhausted: boolean;
  readonly latestVersion: string | null;
  readonly onRecheck: () => void;
  readonly phase: DesktopRecheckPhase;
  readonly runningVersion: string | null;
}) {
  return (
    <div aria-live="polite" className="mt-4">
      <DesktopUndetectedBody
        detectionExhausted={detectionExhausted}
        latestVersion={latestVersion}
        onRecheck={onRecheck}
        phase={phase}
      />
      {runningVersion ? (
        <span className="sr-only">{runningVersion}</span>
      ) : null}
    </div>
  );
}

function DesktopUndetectedBody({
  detectionExhausted,
  latestVersion,
  onRecheck,
  phase,
}: {
  readonly detectionExhausted: boolean;
  readonly latestVersion: string | null;
  readonly onRecheck: () => void;
  readonly phase: DesktopRecheckPhase;
}) {
  if (phase === DesktopRecheckPhase.Checking || detectionExhausted) {
    return (
      <DesktopUndetectedAlert
        latestVersion={latestVersion}
        onRecheck={onRecheck}
        phase={phase}
      />
    );
  }

  return <DesktopDetectionProgress message={describeStillWatching(phase)} />;
}

function DesktopDetectionProgress({ message }: { readonly message: string }) {
  return (
    <div className="flex items-center gap-2 rounded-md bg-muted/50 px-3 py-2 text-muted-foreground text-sm">
      <Loader2Icon className="h-4 w-4 animate-spin" />
      <span>{message}</span>
    </div>
  );
}

function DesktopUndetectedAlert({
  latestVersion,
  onRecheck,
  phase,
}: {
  readonly latestVersion: string | null;
  readonly onRecheck: () => void;
  readonly phase: DesktopRecheckPhase;
}) {
  const checking = phase === DesktopRecheckPhase.Checking;

  return (
    <Alert className="text-left">
      <MonitorIcon />
      <AlertDescription>
        <span>{describeUndetected(phase, latestVersion)}</span>
        <Button
          className="w-full"
          disabled={checking}
          onClick={onRecheck}
          size="sm"
          type="button"
          variant="outline"
        >
          {checking ? (
            <Loader2Icon className="animate-spin" />
          ) : (
            <RefreshCwIcon />
          )}
          {checking ? "Checking…" : "Check again"}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function describeUndetected(
  phase: DesktopRecheckPhase,
  latestVersion: string | null
): string {
  if (phase === DesktopRecheckPhase.Checking) {
    return "Checking for Closedloop Desktop…";
  }

  const lead =
    phase === DesktopRecheckPhase.StillAbsent
      ? "Still not detected."
      : "Closedloop Desktop was not detected.";
  const version = latestVersion
    ? ` Version ${latestVersion} is available and automated setup will install it for you.`
    : "";

  return `${lead}${version} Install or open Closedloop Desktop, then check again.`;
}

function describeStillWatching(phase: DesktopRecheckPhase): string {
  if (phase === DesktopRecheckPhase.StillAbsent) {
    return "Still not detected. Watching for Closedloop Desktop…";
  }

  return "Looking for Closedloop Desktop…";
}
