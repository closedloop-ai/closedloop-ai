"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  IDLE_INVITE_OUTCOME,
  type OnboardingInviteOutcome,
  OnboardingInviteStatus,
} from "../components/guided-onboarding-data";

export function useOnboardingInviteStepOutcome({
  active,
  onAdvance,
  outcome,
}: {
  active: boolean;
  onAdvance: (onSettled: () => void) => void;
  outcome: OnboardingInviteOutcome;
}): {
  advance: () => void;
  isLeaving: () => boolean;
  leave: (post: (onSettled: () => void) => void) => void;
  stepOutcome: OnboardingInviteOutcome;
} {
  const [leftOutcome, setLeftOutcome] =
    useState<OnboardingInviteOutcome | null>(null);
  const [pacedOffFor, setPacedOffFor] =
    useState<OnboardingInviteOutcome | null>(null);
  const [leaving, setLeaving] = useState(false);
  const leavingRef = useRef(false);
  const outcomeRef = useRef(outcome);
  const onAdvanceRef = useRef(onAdvance);
  useEffect(() => {
    onAdvanceRef.current = onAdvance;
    outcomeRef.current = outcome;
  });

  useEffect(() => {
    if (active) {
      return;
    }
    leavingRef.current = false;
    setLeaving(false);
    if (RETIRED_ON_LEAVE.has(outcome.status)) {
      setLeftOutcome(outcome);
    }
  }, [active, outcome]);

  const left = leftOutcome === outcome;

  const leave = useCallback((post: (onSettled: () => void) => void) => {
    if (leavingRef.current) {
      return;
    }
    leavingRef.current = true;
    setLeaving(true);
    setPacedOffFor(outcomeRef.current);
    post(() => {
      leavingRef.current = false;
      setLeaving(false);
    });
  }, []);

  const advance = useCallback(
    () => leave((onSettled) => onAdvanceRef.current(onSettled)),
    [leave]
  );

  useEffect(() => {
    if (
      !active ||
      left ||
      leaving ||
      pacedOffFor === outcome ||
      outcome.status !== OnboardingInviteStatus.Sent
    ) {
      return;
    }
    const timer = setTimeout(advance, INVITE_CONFIRMATION_DURATION_MS);
    return () => clearTimeout(timer);
  }, [active, advance, leaving, left, outcome, pacedOffFor]);

  return {
    advance,
    isLeaving: () => leavingRef.current,
    leave,
    stepOutcome: left ? IDLE_INVITE_OUTCOME : outcome,
  };
}

export const INVITE_CONFIRMATION_DURATION_MS = 1200;

const RETIRED_ON_LEAVE: ReadonlySet<OnboardingInviteStatus> = new Set([
  OnboardingInviteStatus.Sent,
  OnboardingInviteStatus.Partial,
  OnboardingInviteStatus.AlreadyMember,
]);
