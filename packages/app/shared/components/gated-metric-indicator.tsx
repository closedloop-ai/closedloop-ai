"use client";

import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export const GatedMetricIndicatorVariant = {
  Card: "card",
  Centered: "centered",
  Banner: "banner",
} as const;
export type GatedMetricIndicatorVariant =
  (typeof GatedMetricIndicatorVariant)[keyof typeof GatedMetricIndicatorVariant];

export type GatedMetricIndicatorProps = {
  icon: LucideIcon;
  explanation: string;
  ctaLabel: string;
  supportingCopy?: string;
  onAction?: () => void;
  actionHref?: string;
  variant?: GatedMetricIndicatorVariant;
  error?: string | null;
  className?: string;
};

export function GatedMetricIndicator({
  icon: Icon,
  explanation,
  ctaLabel,
  supportingCopy,
  onAction,
  actionHref,
  variant = GatedMetricIndicatorVariant.Centered,
  error,
  className,
}: GatedMetricIndicatorProps) {
  const cta = onAction ? (
    <Button onClick={onAction} size="sm" type="button" variant="outline">
      {ctaLabel}
    </Button>
  ) : null;
  const linkCta =
    !onAction && actionHref ? (
      <Button asChild size="sm" variant="outline">
        <Link href={actionHref} prefetch={false}>
          {ctaLabel}
        </Link>
      </Button>
    ) : null;
  const errorNode = error ? (
    <span className="text-destructive" role="alert">
      {error}
    </span>
  ) : null;
  const bannerErrorNode = error ? <span>{error}</span> : null;

  if (variant === GatedMetricIndicatorVariant.Card) {
    return (
      <div className={cn("flex min-w-0 flex-col items-start gap-1", className)}>
        <span className="text-[var(--muted-foreground)] text-xs leading-5">
          {renderCardCta({ actionHref, ctaLabel, explanation, onAction })}
          {cardSupportingCopy({ actionHref, onAction, supportingCopy })}
        </span>
        {errorNode}
      </div>
    );
  }

  if (variant === GatedMetricIndicatorVariant.Banner) {
    return (
      <Alert
        className={cn(
          "grid-cols-[calc(var(--spacing)*4)_1fr] rounded-xl",
          className
        )}
        variant={error ? "error" : "default"}
      >
        <Icon />
        <AlertDescription className="w-full">
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <span className="min-w-0">{explanation}</span>
            {cta}
            {linkCta}
          </div>
          {bannerErrorNode}
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 text-center text-[var(--muted-foreground)] text-xs",
        className
      )}
    >
      <span className="flex items-center gap-1.5">
        <Icon className="size-3.5 shrink-0" />
        <span>{explanation}</span>
      </span>
      {cta}
      {linkCta}
      {errorNode}
    </div>
  );
}

function renderCardCta({
  actionHref,
  ctaLabel,
  explanation,
  onAction,
}: {
  actionHref?: string;
  ctaLabel: string;
  explanation: string;
  onAction?: () => void;
}): ReactNode {
  if (onAction) {
    return (
      <Button
        className={CARD_CTA_CLASS_NAME}
        onClick={onAction}
        size="sm"
        type="button"
        variant="linkForeground"
      >
        {ctaLabel}
      </Button>
    );
  }
  if (actionHref) {
    return (
      <Button
        asChild
        className={CARD_CTA_CLASS_NAME}
        size="sm"
        variant="linkForeground"
      >
        <Link href={actionHref} prefetch={false}>
          {ctaLabel}
        </Link>
      </Button>
    );
  }
  return <span>{explanation}</span>;
}

function cardSupportingCopy({
  actionHref,
  onAction,
  supportingCopy,
}: {
  actionHref?: string;
  onAction?: () => void;
  supportingCopy?: string;
}): ReactNode {
  if (!(supportingCopy && (onAction || actionHref))) {
    return null;
  }
  return ` ${supportingCopy}`;
}

const CARD_CTA_CLASS_NAME =
  "h-auto p-0 align-baseline font-medium text-xs underline decoration-border underline-offset-2 hover:decoration-foreground";
