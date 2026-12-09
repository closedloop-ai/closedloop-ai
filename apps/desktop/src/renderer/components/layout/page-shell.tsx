import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@closedloop-ai/design-system/components/ui/card";
import type { ReactNode } from "react";

export const DASHBOARD_METRIC_CARD_CLASS_NAME =
  "h-full [&_[data-slot='card-title']]:text-3xl";

export const DASHBOARD_GRID_CLASS_NAME =
  "grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4";

export function cx(
  ...classes: Array<string | false | null | undefined>
): string {
  return classes.filter(Boolean).join(" ");
}

export function PageShell({
  title,
  description,
  children,
  fullWidth = false,
  actions,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
  fullWidth?: boolean;
  actions?: ReactNode;
}) {
  return (
    <div
      className={cx(
        "flex w-full flex-col gap-6",
        fullWidth ? "px-4 py-6" : "mx-auto max-w-[1500px] p-6"
      )}
    >
      {title || description || actions ? (
        <section className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            {title ? (
              <h1 className="font-semibold text-[1.75rem] text-[var(--foreground)] tracking-tight">
                {title}
              </h1>
            ) : null}
            {description ? (
              <p className="text-[var(--muted-foreground)] text-sm">
                {description}
              </p>
            ) : null}
          </div>
          {actions ? (
            <div className="flex flex-wrap items-center gap-3">{actions}</div>
          ) : null}
        </section>
      ) : null}
      {children}
    </div>
  );
}

export function DashboardCard({
  title,
  description,
  children,
  className,
  contentClassName,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  return (
    <Card
      className={cx(
        "min-w-0 rounded-[1.25rem] border-border bg-card",
        className
      )}
    >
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
      <CardContent className={cx("min-w-0 px-4 sm:px-6", contentClassName)}>
        {children}
      </CardContent>
    </Card>
  );
}
