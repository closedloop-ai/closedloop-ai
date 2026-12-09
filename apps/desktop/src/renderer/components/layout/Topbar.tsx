import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@closedloop-ai/design-system/components/ui/breadcrumb";
import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { useSidebar } from "@closedloop-ai/design-system/components/ui/sidebar";
import { Skeleton } from "@closedloop-ai/design-system/components/ui/skeleton";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import { PanelLeftIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import type { DocsAnchor } from "../../navigation/docs-anchor";
import { isMacOS, macStoplightClearance } from "../../platform";
import {
  DESKTOP_LOCAL_READ_REASON_COPY,
  DesktopLocalReadReason,
} from "../../shared-agent-sessions/desktop-app-core-mode";
import { useDesktopLocalReadReason } from "../../shared-agent-sessions/desktop-app-core-provider";
import { HelpOnThisButton } from "../help/help-on-this-button";

export type TopbarBreadcrumb = {
  label: string;
  href?: string;
  pending?: boolean;
};

type TopbarProps = {
  breadcrumbs: TopbarBreadcrumb[];

  actions?: ReactNode;

  docsAnchor?: DocsAnchor | null;
};

export function Topbar({
  actions,
  breadcrumbs,
  docsAnchor = null,
}: TopbarProps) {
  const { isMobile, state, toggleSidebar } = useSidebar();
  const collapsed = state === "collapsed";

  const headerUnderStoplights = collapsed || isMobile;
  const isMac = isMacOS();
  const localReadReason = useDesktopLocalReadReason();
  const isOffline = localReadReason === DesktopLocalReadReason.Offline;

  return (
    <header
      className={cn(
        "flex h-[42px] min-w-0 shrink-0 items-center gap-3 border-b bg-[var(--background)] px-3",
        isMac && "app-region-drag",
        headerUnderStoplights && macStoplightClearance()
      )}
    >
      <Button
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        className="app-region-no-drag text-[var(--muted-foreground)]"
        onClick={toggleSidebar}
        size="icon-sm"
        title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        type="button"
        variant="ghost"
      >
        {/* ISS-12300 D4: the mirror of the comments button's PanelRightIcon,
            at the same size: no size class, so `icon-sm` sizes both. */}
        <PanelLeftIcon />
      </Button>

      {}
      <Breadcrumb className="app-region-no-drag min-w-0">
        <BreadcrumbList className="flex-nowrap">
          {breadcrumbs.map((crumb, index) => (
            <Fragment key={crumb.href ?? crumb.label}>
              {index > 0 && <BreadcrumbSeparator className="shrink-0" />}
              <BreadcrumbSegment
                crumb={crumb}
                isLast={index === breadcrumbs.length - 1}
              />
            </Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>

      <div className="flex-1" />

      {actions ? (
        <div className="app-region-no-drag flex items-center gap-2">
          {actions}
        </div>
      ) : null}

      <span
        aria-atomic="true"
        aria-live="polite"
        className={cn(
          "app-region-no-drag whitespace-nowrap text-[var(--muted-foreground)] text-sm",
          !isOffline && "sr-only"
        )}
        role={isOffline ? "status" : undefined}
      >
        {isOffline ? DESKTOP_LOCAL_READ_REASON_COPY[localReadReason] : null}
      </span>

      {}
      <HelpOnThisButton anchor={docsAnchor} />
    </header>
  );
}

function BreadcrumbSegment({
  crumb,
  isLast,
}: {
  crumb: TopbarBreadcrumb;
  isLast: boolean;
}) {
  if (isLast) {
    if (crumb.pending) {
      return (
        <BreadcrumbItem className="min-w-0">
          <BreadcrumbPage aria-label={crumb.label} aria-live="polite">
            <Skeleton className="h-4 w-32" />
          </BreadcrumbPage>
        </BreadcrumbItem>
      );
    }
    return (
      <BreadcrumbItem className="min-w-0">
        <BreadcrumbPage className="truncate">{crumb.label}</BreadcrumbPage>
      </BreadcrumbItem>
    );
  }
  if (crumb.href) {
    return (
      <BreadcrumbItem className="shrink-0">
        <BreadcrumbLink asChild>
          <Link href={crumb.href}>{crumb.label}</Link>
        </BreadcrumbLink>
      </BreadcrumbItem>
    );
  }
  return (
    <BreadcrumbItem className="shrink-0">
      <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
    </BreadcrumbItem>
  );
}
