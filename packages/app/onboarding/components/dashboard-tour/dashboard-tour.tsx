"use client";

import type { OnboardingTourSource } from "@repo/api/src/types/onboarding-analytics";
import { Button } from "@repo/design-system/components/ui/button";
import { ArrowRightIcon, ChevronLeftIcon, Loader2Icon } from "lucide-react";
import {
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePrefersReducedMotion } from "../../../shared/hooks/use-prefers-reduced-motion";
import { useDashboardTourAnalytics } from "./dashboard-tour-analytics";
import {
  anchorScrollTop,
  CALLOUT_WIDTH,
  DOCK,
  getScrollParent,
  measureRect,
  OVERLAY_Z_INDEX,
  type Rect,
  rectsMatch,
  skipTranslation,
  spotlightHole,
} from "./dashboard-tour-geometry";
import { TourCloseReason, type TourStep } from "./dashboard-tour-types";

const SKIP_ANIMATION_MS = 460;
const MEASURE_INTERVAL_MS = 50;
const MEASURE_WINDOW_MS = 800;
const ANCHOR_WATCH_INTERVAL_MS = 250;

function useSpotlightRect({
  active,
  step,
  prefersReduced,
}: {
  active: boolean;
  step: TourStep | undefined;
  prefersReduced: boolean;
}): Rect | null {
  const [rect, setRect] = useState<Rect | null>(null);

  useEffect(() => {
    if (!(active && step)) {
      setRect(null);
      return;
    }
    const el = globalThis.document.querySelector<HTMLElement>(
      `[data-tour="${step.sel}"]`
    );
    if (!el) {
      setRect(null);
      return;
    }
    const scrollEl = getScrollParent(el);
    if (scrollEl) {
      scrollEl.scrollTo({
        top: anchorScrollTop({
          containerScrollTop: scrollEl.scrollTop,
          containerTop: scrollEl.getBoundingClientRect().top,
          anchorTop: el.getBoundingClientRect().top,
        }),
        behavior: prefersReduced ? "auto" : "smooth",
      });
    }
    let last: Rect | null = null;
    const measure = () => {
      const next = measureRect(el);
      if (!rectsMatch(last, next)) {
        last = next;
        setRect(next);
      }
    };
    measure();
    const settling = globalThis.setInterval(measure, MEASURE_INTERVAL_MS);
    const stopSettling = globalThis.setTimeout(
      () => globalThis.clearInterval(settling),
      MEASURE_WINDOW_MS
    );
    const watching = globalThis.setInterval(measure, ANCHOR_WATCH_INTERVAL_MS);
    globalThis.addEventListener("resize", measure);
    scrollEl?.addEventListener("scroll", measure, { passive: true });
    return () => {
      globalThis.clearInterval(settling);
      globalThis.clearTimeout(stopSettling);
      globalThis.clearInterval(watching);
      globalThis.removeEventListener("resize", measure);
      scrollEl?.removeEventListener("scroll", measure);
    };
  }, [active, step, prefersReduced]);

  return rect;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: what is left after the geometry, the intro card and the spotlight measure moved out is the chrome's own conditional styling — the skip animation and the step-position ternaries, which read as one piece of layout and fragment into indirection if split further.
export function Tour({
  active,
  resolveSteps,
  onClose,
  completeLabel = DASHBOARD_TOUR_DEFAULT_COMPLETE_LABEL,
  isStepReady = everyStepReady,
  tourSource,
}: {
  active: boolean;
  resolveSteps: () => readonly TourStep[];
  onClose: (reason: TourCloseReason) => void;
  completeLabel?: string;
  isStepReady?: (anchor: TourStep["sel"]) => boolean;
  tourSource?: OnboardingTourSource;
}) {
  const [idx, setIdx] = useState(0);
  const [skip, setSkip] = useState<{ dx: number; dy: number } | null>(null);
  const skipping = useRef(false);
  const calloutRef = useRef<HTMLDivElement | null>(null);
  const prefersReduced = usePrefersReducedMotion();
  const [runSteps, setRunSteps] = useState<readonly TourStep[]>(() =>
    active ? startRun(resolveSteps) : NO_STEPS
  );
  const [frozenAt, setFrozenAt] = useState(active);
  if (active !== frozenAt) {
    setFrozenAt(active);
    if (active) {
      setRunSteps(startRun(resolveSteps));
      setIdx(0);
      setSkip(null);
      skipping.current = false;
    }
  }
  const step = runSteps[idx];

  const { captureTourBack, captureTourEnd } = useDashboardTourAnalytics({
    active,
    step,
    stepIndex: idx,
    tourSource,
  });

  const rect = useSpotlightRect({ active, step, prefersReduced });

  useEffect(() => {
    if (active && step) {
      calloutRef.current?.focus();
    }
  }, [active, step]);

  const close = useCallback(
    (reason: TourCloseReason) => {
      captureTourEnd(reason);
      onClose(reason);
    },
    [captureTourEnd, onClose]
  );

  useEffect(() => {
    if (active && runSteps.length === 0) {
      close(TourCloseReason.Empty);
    }
  }, [active, close, runSteps]);

  const startSkip = useCallback(() => {
    if (skipping.current) {
      return;
    }
    skipping.current = true;
    const btn =
      globalThis.document.querySelector<HTMLElement>("[data-tour-btn]");
    const co = calloutRef.current;
    if (prefersReduced || !(btn && co)) {
      close(TourCloseReason.Skip);
      return;
    }
    setSkip(skipTranslation(measureRect(co), measureRect(btn)));
    globalThis.setTimeout(() => close(TourCloseReason.Skip), SKIP_ANIMATION_MS);
  }, [close, prefersReduced]);

  if (!(active && step)) {
    return null;
  }

  const last = idx === runSteps.length - 1;
  const first = idx === 0;
  const nextStep = runSteps[idx + 1];
  const nextReady = nextStep === undefined || isStepReady(nextStep.sel);
  const next = () =>
    last ? close(TourCloseReason.Done) : setIdx((i) => i + 1);
  const back = () => {
    captureTourBack();
    setIdx((i) => Math.max(0, i - 1));
  };

  const hole = spotlightHole(rect);

  const cardChrome: CSSProperties = {
    background: "var(--background)",
    border: "1px solid var(--border)",
    borderRadius: 14,
    boxShadow: "0 24px 60px -16px rgba(0,0,0,0.5)",
    transformOrigin: "center center",
    transform: skip
      ? `translate(${skip.dx}px, ${skip.dy}px) scale(0.06)`
      : "none",
    opacity: skip ? 0 : 1,
    animation:
      skip || prefersReduced ? "none" : "ob-rise .28s cubic-bezier(.2,.7,.3,1)",
    transition: skip
      ? "transform .44s cubic-bezier(.4,0,.2,1), opacity .44s ease"
      : "none",
    pointerEvents: skip ? "none" : "auto",
  };

  const dialogProps: HTMLAttributes<HTMLDivElement> = {
    role: "dialog",
    "aria-modal": true,
    "aria-label": step.title,
    tabIndex: -1,
    onKeyDown: (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        startSkip();
      }
    },
  };

  const dots = (
    <span style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
      {runSteps.map((_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: progress dots are positional
          key={i}
          style={{
            width: i === idx ? 16 : 6,
            height: 6,
            borderRadius: 999,
            background: i === idx ? "var(--primary)" : "var(--input-border)",
            transition: prefersReduced ? "none" : "width .2s, background .2s",
          }}
        />
      ))}
    </span>
  );

  return (
    <div style={{ display: "contents" }}>
      <button
        aria-label="Skip tour"
        onClick={startSkip}
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 60,
          border: "none",
          background: "transparent",
          cursor: "default",
          pointerEvents: "auto",
        }}
        type="button"
      />

      {hole ? (
        <div
          style={{
            position: "fixed",
            top: hole.top,
            left: hole.left,
            width: hole.width,
            height: hole.height,
            borderRadius: 14,
            zIndex: OVERLAY_Z_INDEX,
            pointerEvents: "none",
            opacity: skip ? 0 : 1,
            boxShadow:
              "0 0 0 9999px color-mix(in oklab, var(--foreground) 52%, transparent)",
            outline: "2px solid var(--primary)",
            transition: prefersReduced
              ? "none"
              : "top .32s cubic-bezier(.3,.7,.3,1), left .32s cubic-bezier(.3,.7,.3,1), width .32s, height .32s, opacity .35s ease",
          }}
        />
      ) : (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: OVERLAY_Z_INDEX,
            pointerEvents: "none",
            background:
              "color-mix(in oklab, var(--foreground) 52%, transparent)",
            opacity: skip ? 0 : 1,
            transition: prefersReduced ? "none" : "opacity .35s ease",
          }}
        />
      )}

      <div
        ref={calloutRef}
        {...dialogProps}
        style={{
          ...cardChrome,
          outline: "none",
          position: "fixed",
          right: DOCK,
          bottom: DOCK,
          width: CALLOUT_WIDTH,
          zIndex: 62,
          padding: "16px 18px 14px",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            marginBottom: 8,
          }}
        >
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: "0.04em",
              textTransform: "uppercase",
              color: "var(--primary)",
            }}
          >
            {step.eyebrow || `Step ${idx + 1}`}
          </span>
          {dots}
        </div>
        <div
          style={{
            fontSize: 15.5,
            fontWeight: 600,
            letterSpacing: "-0.01em",
            lineHeight: 1.2,
          }}
        >
          {step.title}
        </div>
        <p
          style={{
            margin: "6px 0 0",
            fontSize: 12.5,
            lineHeight: 1.5,
            color: "var(--muted-foreground)",
            textWrap: "pretty",
          }}
        >
          {step.body}
        </p>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            marginTop: 14,
          }}
        >
          <button
            onClick={startSkip}
            style={{
              border: "none",
              background: "none",
              padding: "4px 2px",
              cursor: "pointer",
              color: "var(--muted-foreground)",
              font: "inherit",
              fontSize: 12.5,
            }}
            type="button"
          >
            Skip tour
          </button>
          <span style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
            {first ? null : (
              <Button onClick={back} size="sm" type="button" variant="outline">
                <ChevronLeftIcon className="size-3.5" />
                Back
              </Button>
            )}
            <Button
              aria-disabled={!nextReady}
              className="aria-disabled:opacity-50"
              onClick={nextReady ? next : undefined}
              size="sm"
              type="button"
            >
              {last ? completeLabel : "Next"}
              {nextControlIcon({ last, nextReady, prefersReduced })}
            </Button>
          </span>
        </div>
      </div>
    </div>
  );
}

const NO_STEPS: readonly TourStep[] = [];

function startRun(
  resolveSteps: () => readonly TourStep[]
): readonly TourStep[] {
  const steps = resolveSteps();
  if (steps.length === 0 && process.env.NODE_ENV !== "production") {
    throw new Error(
      "Tour was activated with an empty run list: `resolveSteps` returned no steps. Resolve the run when Tour asks — a list that arrives after activation is never read."
    );
  }
  return steps;
}

export const DASHBOARD_TOUR_DEFAULT_COMPLETE_LABEL = "Done";

function everyStepReady(): boolean {
  return true;
}

function nextControlIcon({
  last,
  nextReady,
  prefersReduced,
}: {
  last: boolean;
  nextReady: boolean;
  prefersReduced: boolean;
}): ReactNode {
  if (last) {
    return null;
  }
  if (nextReady) {
    return <ArrowRightIcon className="size-3.5" />;
  }
  return (
    <Loader2Icon
      className={prefersReduced ? "size-3.5" : "size-3.5 animate-spin"}
    />
  );
}
