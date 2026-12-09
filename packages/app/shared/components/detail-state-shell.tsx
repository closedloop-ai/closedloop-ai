"use client";

import { ApiError } from "@repo/app/shared/api/api-error";
import { PageHeading } from "@repo/app/shared/components/page-heading";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import type { LucideIcon } from "lucide-react";
import { AlertCircleIcon, ArrowLeftIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import "./paged-list-loading.css";

export const DetailErrorKind = {
  NotPresent: "not-present",
  ProviderError: "provider-error",
} as const;
export type DetailErrorKind =
  (typeof DetailErrorKind)[keyof typeof DetailErrorKind];

export function classifyDetailError(error: unknown): DetailErrorKind {
  if (error instanceof ApiError && error.isNotFound()) {
    return DetailErrorKind.NotPresent;
  }
  if (error === undefined || error === null) {
    return DetailErrorKind.NotPresent;
  }
  return DetailErrorKind.ProviderError;
}

export function DetailLoadingSkeleton({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children?: ReactNode;
}) {
  if (children == null) {
    return (
      <output aria-busy="true" aria-label={label} className="contents">
        <Skeleton aria-hidden className={cn("w-full", className)} />
      </output>
    );
  }
  return (
    <>
      <LoadingLiveStatus label={label} />
      <div
        aria-busy="true"
        className="list-loading-shimmer"
        data-slot="section-loading"
      >
        <div aria-hidden="true" className={className} inert>
          {children}
        </div>
      </div>
    </>
  );
}

export function LoadingLiveStatus({ label }: { label: string }) {
  const [text, setText] = useState("");
  useEffect(() => {
    setText(label);
  }, [label]);
  return (
    <span
      aria-label={label}
      aria-live="polite"
      className="sr-only"
      role="status"
    >
      {text}
    </span>
  );
}

export function DetailBackLink({
  href,
  label,
}: {
  href: string;
  label: string;
}) {
  return (
    <Link className="sd3-back" href={href}>
      <ArrowLeftIcon aria-hidden className="size-3.5" />
      {label}
    </Link>
  );
}

export function DetailEmptyState({
  backHref,
  backLabel,
  title,
  description,
  icon = AlertCircleIcon,
}: {
  backHref: string;
  backLabel: string;
  title: string;
  description: string;
  icon?: LucideIcon;
}) {
  return (
    <EmptyState
      action={<DetailBackLink href={backHref} label={backLabel} />}
      className="py-16"
      description={description}
      icon={icon}
      title={title}
    />
  );
}

export function DetailStateShell({
  className,
  heading,
  children,
}: {
  className?: string;
  heading?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      {heading === undefined ? null : <PageHeading>{heading}</PageHeading>}
      {children}
    </div>
  );
}
