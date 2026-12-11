"use client";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@repo/design-system/components/ui/breadcrumb";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@repo/design-system/components/ui/sidebar";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { usePath } from "@repo/navigation/use-path";
import type { LucideIcon } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import {
  PROTOTYPE_SHELL_NAVIGATION_ICONS,
  PROTOTYPE_SHELL_NAVIGATION_SECTIONS,
} from "./prototype-shell-navigation";
import { PrototypeShellWorkspaceMenu } from "./prototype-shell-workspace-menu";
import { ShellSidebar } from "./shell-sidebar";

export type PrototypeShellCrumb = {
  readonly label: string;
  readonly href?: string;
  readonly isCurrent?: boolean;
};

export type PrototypeShellBreadcrumbs =
  | readonly PrototypeShellCrumb[]
  | ((currentPath: string) => readonly PrototypeShellCrumb[]);

export type PrototypeShellProps = {
  readonly breadcrumbs: PrototypeShellBreadcrumbs;
  readonly activePath?: string;
  readonly actions?: ReactNode;
  readonly contentClassName?: string;
  readonly children: ReactNode;
};

export function PrototypeShell({
  actions,
  activePath,
  breadcrumbs,
  children,
  contentClassName,
}: PrototypeShellProps) {
  const [navigationAdapter] = useState(
    () => createMemoryNavigation({ initialPath: activePath ?? "/" }).adapter
  );

  return (
    <NavigationProvider adapter={navigationAdapter}>
      <PrototypeShellFrame
        actions={actions}
        breadcrumbs={breadcrumbs}
        contentClassName={contentClassName}
      >
        {children}
      </PrototypeShellFrame>
    </NavigationProvider>
  );
}

function PrototypeShellFrame({
  actions,
  breadcrumbs,
  children,
  contentClassName,
}: Omit<PrototypeShellProps, "activePath">) {
  const currentPath = usePath();
  const resolvedBreadcrumbs =
    typeof breadcrumbs === "function" ? breadcrumbs(currentPath) : breadcrumbs;

  return (
    <SidebarProvider className="h-svh">
      <ShellSidebar
        activePath={currentPath}
        renderIcon={(destinationId) => renderPrototypeShellIcon(destinationId)}
        sections={PROTOTYPE_SHELL_NAVIGATION_SECTIONS}
        workspaceHeader={<PrototypeShellWorkspaceMenu />}
      />
      <SidebarInset>
        <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-border border-b px-4">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger className="-ml-1 text-muted-foreground" />
            <Breadcrumb>
              <BreadcrumbList>
                {resolvedBreadcrumbs.map((crumb, index) => (
                  <Fragment key={crumb.label}>
                    <BreadcrumbItem>
                      {renderPrototypeShellCrumb(crumb)}
                    </BreadcrumbItem>
                    {index < resolvedBreadcrumbs.length - 1 ? (
                      <BreadcrumbSeparator />
                    ) : null}
                  </Fragment>
                ))}
              </BreadcrumbList>
            </Breadcrumb>
          </div>
          {actions ? (
            <div className="flex items-center gap-2">{actions}</div>
          ) : null}
        </header>
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col overflow-auto p-6",
            contentClassName
          )}
        >
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

function renderPrototypeShellCrumb(crumb: PrototypeShellCrumb): ReactNode {
  if (crumb.isCurrent) {
    return <BreadcrumbPage>{crumb.label}</BreadcrumbPage>;
  }
  if (crumb.href) {
    return (
      <BreadcrumbLink asChild>
        <Link href={crumb.href}>{crumb.label}</Link>
      </BreadcrumbLink>
    );
  }
  return <BreadcrumbLink>{crumb.label}</BreadcrumbLink>;
}

function renderPrototypeShellIcon(destinationId: string): ReactNode {
  const Icon = (
    PROTOTYPE_SHELL_NAVIGATION_ICONS as Record<string, LucideIcon | undefined>
  )[destinationId];
  return Icon ? <Icon /> : null;
}
