"use client";

import { Progress } from "@repo/design-system/components/ui/progress";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatNumber } from "../../shared/lib/format-utils";

export const BANNER_EXIT_ANIMATION_MS = 300;

export const DEFAULT_LABEL = "Analyzing session records";

export function OnboardingAnalysisBanner({
  active,
  analyzed,
  found,
  label,
  onHeightChange,
  percent,
  counterUnit,
  progressLabel = "Session analysis status",
  detail,
  helpLink,
}: {
  active: boolean;
  analyzed: number | null;
  found: number | null;
  label?: string | null;
  onHeightChange?: (height: number) => void;
  percent: number | null;
  counterUnit?: string;
  progressLabel?: string;
  detail?: string | null;
  helpLink?: AnalysisBannerHelpLink | null;
}) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const lastReportedHeightRef = useRef<number | null>(null);
  const [mounted, setMounted] = useState(active);
  const exiting = mounted && !active;
  const lastStatedRef = useRef({ counterUnit, label, percent, progressLabel });
  const lastStatedCounterRef = useRef<string | null>(null);
  if (!exiting) {
    lastStatedRef.current = { counterUnit, label, percent, progressLabel };
  }

  useEffect(() => {
    if (active) {
      setMounted(true);
      return;
    }
    if (!mounted) {
      return;
    }
    const timer = setTimeout(() => setMounted(false), BANNER_EXIT_ANIMATION_MS);
    return () => clearTimeout(timer);
  }, [active, mounted]);

  useLayoutEffect(() => {
    const surface = mounted ? surfaceRef.current : null;
    const report = (height: number) => {
      lastReportedHeightRef.current = height;
      onHeightChange?.(height);
    };
    if (!surface) {
      report(0);
      return;
    }

    const measure = () => surface.getBoundingClientRect().height;
    report(measure());

    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      const height = measure();
      if (height === lastReportedHeightRef.current) {
        return;
      }
      report(height);
    });
    observer.observe(surface);
    return () => observer.disconnect();
  }, [mounted, onHeightChange]);

  if (!mounted) {
    return null;
  }

  const counter = getCounterLabel(analyzed, found);
  if (!exiting) {
    lastStatedCounterRef.current = counter;
  }
  const stated = exiting
    ? {
        counterUnit: counterUnit ?? lastStatedRef.current.counterUnit,
        label: label ?? lastStatedRef.current.label,
        percent: percent ?? lastStatedRef.current.percent,
        progressLabel,
      }
    : { counterUnit, label, percent, progressLabel };
  const statedCounter = exiting
    ? (counter ?? lastStatedCounterRef.current)
    : counter;

  return (
    <div
      aria-hidden={exiting}
      className={`fixed top-0 right-0 left-0 z-40 overflow-hidden bg-primary text-primary-foreground duration-300 md:left-[var(--sidebar-width)] ${
        exiting
          ? "slide-out-to-top-2 fade-out animate-out"
          : "slide-in-from-top-2 fade-in animate-in"
      }`}
      data-exiting={exiting ? "" : undefined}
      ref={surfaceRef}
    >
      <div className="flex h-9 items-center gap-2 px-4">
        <span className="min-w-0 truncate font-medium text-xs" role="status">
          {stated.label ?? DEFAULT_LABEL}
        </span>
        {statedCounter === null ? null : (
          <span className="ml-auto shrink-0 text-primary-foreground/80 text-xs tabular-nums">
            {statedCounter}
            {stated.counterUnit ? ` ${stated.counterUnit}` : ""}
          </span>
        )}
      </div>
      {exiting ? null : <BannerDetail detail={detail} helpLink={helpLink} />}
      <Progress
        aria-label={stated.progressLabel}
        className="h-0.5 -translate-y-0.5 rounded-none bg-primary-foreground/20 [&_[data-slot=progress-indicator]]:bg-primary-foreground"
        sweep
        value={stated.percent ?? undefined}
      />
    </div>
  );
}

function getCounterLabel(
  analyzed: number | null,
  found: number | null
): string | null {
  if (analyzed === null || found === null) {
    return null;
  }
  return `${formatNumber(analyzed)} / ${formatNumber(found)}`;
}

export type AnalysisBannerHelpLink = {
  href: string;
  label: string;
};

function BannerDetail({
  detail,
  helpLink,
}: Readonly<{
  detail: string | null | undefined;
  helpLink: AnalysisBannerHelpLink | null | undefined;
}>) {
  if (!detail) {
    return null;
  }
  return (
    <p className="px-4 pb-2 text-primary-foreground/80 text-xs" role="status">
      {detail}
      {helpLink ? (
        <>
          {" "}
          <a
            className="font-medium text-primary-foreground underline underline-offset-2"
            href={helpLink.href}
            rel="noreferrer"
            target="_blank"
          >
            {helpLink.label}
          </a>
        </>
      ) : null}
    </p>
  );
}
