"use client";

import { PendingOnboardingStep } from "@repo/api/src/types/onboarding-phase";
import { cn } from "@repo/design-system/lib/utils";
import { CheckIcon } from "lucide-react";
import type {
  SetupGate,
  SetupGateStep,
  SetupGateStepState,
} from "../lib/first-user-setup-gate";
import {
  GETTING_STARTED_STEP_CONTENT,
  GettingStartedStepGlyph,
} from "./getting-started-card-shell";

export type SetupGateStepListCopy = {
  listLabel: string;
  stepComplete: string;
  stepIncomplete: string;
};

export type SyncPolicyGateNoticeCopy = {
  downloaded: string;
  explanation: string;
};

export function setupGateStepLabel(step: SetupGateStep): string {
  return GETTING_STARTED_STEP_CONTENT[step].label;
}

export function SetupGateStepList({
  className,
  completedOnly = false,
  copy,
  gate,
}: {
  className?: string;
  completedOnly?: boolean;
  copy: SetupGateStepListCopy;
  gate: SetupGate;
}) {
  const steps = completedOnly
    ? gate.steps.filter((state) => state.complete)
    : gate.steps;
  if (steps.length === 0) {
    return null;
  }
  return (
    <ol
      aria-label={copy.listLabel}
      className={cn("flex flex-col gap-1.5", className)}
      data-slot="setup-gate-steps"
    >
      {steps.map((state) => (
        <SetupGateStepRow
          copy={copy}
          current={state.step === gate.nextStep}
          key={state.step}
          state={state}
        />
      ))}
    </ol>
  );
}

function SetupGateStepRow({
  copy,
  current,
  state,
}: {
  copy: SetupGateStepListCopy;
  current: boolean;
  state: SetupGateStepState;
}) {
  return (
    <li
      aria-current={current ? "step" : undefined}
      className={cn(
        "flex items-center gap-2 text-xs",
        current ? "font-medium text-foreground" : "text-muted-foreground"
      )}
      data-complete={state.complete || undefined}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex shrink-0 [&>svg]:size-3.5",
          state.complete && "text-success",
          current && "text-primary"
        )}
      >
        {state.complete ? (
          <CheckIcon />
        ) : (
          <GettingStartedStepGlyph step={state.step} />
        )}
      </span>
      <span className="min-w-0 truncate">{setupGateStepLabel(state.step)}</span>
      <span className="sr-only">
        {state.complete ? copy.stepComplete : copy.stepIncomplete}
      </span>
    </li>
  );
}

export function SyncPolicyGateNotice({
  copy,
  gate,
}: {
  copy: SyncPolicyGateNoticeCopy;
  gate: SetupGate;
}) {
  const downloaded = gate.steps.some(
    (state) =>
      state.step === PendingOnboardingStep.DownloadDesktop && state.complete
  );
  return (
    <div
      className="mt-4 flex flex-col gap-1.5 text-sm"
      data-slot="sync-policy-gate-notice"
    >
      {downloaded ? (
        <p className="flex items-center gap-2 font-medium text-foreground">
          <CheckIcon aria-hidden="true" className="size-4 text-success" />
          {copy.downloaded}
        </p>
      ) : null}
      <p className="text-muted-foreground leading-relaxed">
        {copy.explanation}
      </p>
    </div>
  );
}
