"use client";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/design-system/components/ui/card";
import { cn } from "@repo/design-system/lib/utils";
import type { ReactNode } from "react";
import { ExpandableWidget, WidgetExpandButton } from "./expandable-widget";

export const DASHBOARD_METRIC_CARD_CLASS_NAME =
  "h-full [&_[data-slot='card-title']]:text-3xl";

export function DashboardCard({
  title,
  description,
  children,
  className,
  contentClassName,
  fixedHeightClassName,
  expandLabel,
  contentHasOwnTitle = false,
  notice,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  fixedHeightClassName?: string;
  expandLabel?: string;
  contentHasOwnTitle?: boolean;
  notice?: ReactNode;
}) {
  const widgetLabel = expandLabel ?? title;
  const titleInContent = Boolean(title) || contentHasOwnTitle;
  const fillMode = Boolean(fixedHeightClassName);

  const renderCard = (isExpanded: boolean) => (
    <Card
      className={cn(
        "min-w-0 rounded-[1.25rem] border-border bg-card",
        fillMode && isExpanded && "flex h-full flex-col",
        className
      )}
    >
      {notice}
      {title ? (
        <CardHeader className="px-4 sm:px-6">
          <CardTitle className="min-w-0 font-semibold text-xl tracking-tight">
            {title}
          </CardTitle>
          {description ? (
            <CardDescription>{description}</CardDescription>
          ) : null}
        </CardHeader>
      ) : null}
      <CardContent
        className={cn(
          "min-w-0 px-4 sm:px-6",
          fillMode && (isExpanded ? "min-h-0 flex-1" : fixedHeightClassName),
          contentClassName
        )}
      >
        {children}
      </CardContent>
    </Card>
  );

  if (!widgetLabel) {
    return renderCard(false);
  }

  if (fillMode) {
    return (
      <ExpandableWidget
        contentClassName="h-full"
        title={widgetLabel}
        titleInContent={titleInContent}
      >
        {({ expand, isExpanded }) => (
          <>
            {renderCard(isExpanded)}
            {isExpanded ? null : (
              <WidgetExpandButton label={widgetLabel} onClick={expand} />
            )}
          </>
        )}
      </ExpandableWidget>
    );
  }

  return (
    <ExpandableWidget title={widgetLabel} titleInContent={titleInContent}>
      {renderCard(false)}
    </ExpandableWidget>
  );
}
