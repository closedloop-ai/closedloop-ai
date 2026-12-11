import {
  DocumentHostBreadcrumbs,
  DocumentHostMobileSearch,
  DocumentHostSidebarTrigger,
} from "@repo/app/documents/components/document-host-context";
import { PageHeading } from "@repo/app/shared/components/page-heading";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@repo/design-system/components/ui/breadcrumb";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import { Fragment, type ReactNode } from "react";

export type BreadcrumbEntry = {
  label: string;
  href?: string;
};

export type HeaderProps = {
  sidebarTrigger?: ReactNode;
  mobileSearch?: ReactNode;
  breadcrumbs: BreadcrumbEntry[];
  afterBreadcrumbs?: ReactNode;
  moreMenu?: ReactNode;
  children?: ReactNode;
  className?: string;
  suppressPageHeading?: boolean;
};

export const Header = ({
  breadcrumbs,
  sidebarTrigger = <DocumentHostSidebarTrigger />,
  mobileSearch = <DocumentHostMobileSearch />,
  afterBreadcrumbs,
  moreMenu,
  children,
  className,
  suppressPageHeading = false,
}: HeaderProps) => {
  const trailingCluster = Boolean(afterBreadcrumbs || moreMenu);
  return (
    <header
      className={cn(
        "flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2",
        className
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {sidebarTrigger}

        {suppressPageHeading ? null : (
          <HeaderPageHeading breadcrumbs={breadcrumbs} />
        )}
        <DocumentHostBreadcrumbs>
          <Breadcrumb
            className={cn("min-w-0", trailingCluster ? undefined : "flex-1")}
          >
            <BreadcrumbList className="flex-nowrap">
              {breadcrumbs.map((entry, index) => {
                const isLast = index === breadcrumbs.length - 1;
                const isImmediateParent = index === breadcrumbs.length - 2;
                return (
                  <Fragment key={entry.href ?? entry.label}>
                    {index > 0 && (
                      <BreadcrumbSeparator
                        className={
                          isImmediateParent
                            ? "shrink-0"
                            : "hidden shrink-0 md:block"
                        }
                      />
                    )}
                    <BreadcrumbItem
                      className={breadcrumbItemClassName({
                        isLast,
                        isImmediateParent,
                        capParent: !trailingCluster,
                      })}
                    >
                      {isLast || !entry.href ? (
                        <BreadcrumbPage
                          className={isLast ? "block truncate" : undefined}
                          title={isLast ? entry.label : undefined}
                        >
                          {entry.label}
                        </BreadcrumbPage>
                      ) : (
                        <BreadcrumbLink asChild>
                          <Link
                            className={
                              isImmediateParent ? "block truncate" : undefined
                            }
                            href={entry.href}
                            title={isImmediateParent ? entry.label : undefined}
                          >
                            {entry.label}
                          </Link>
                        </BreadcrumbLink>
                      )}
                    </BreadcrumbItem>
                  </Fragment>
                );
              })}
            </BreadcrumbList>
          </Breadcrumb>
        </DocumentHostBreadcrumbs>
        {trailingCluster ? (
          <div className="flex shrink-0 items-center gap-0.5">
            {afterBreadcrumbs}
            {moreMenu}
          </div>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        {mobileSearch}
        {children}
      </div>
    </header>
  );
};

const HeaderPageHeading = ({
  breadcrumbs,
}: {
  breadcrumbs: BreadcrumbEntry[];
}) => {
  const label = breadcrumbs.at(-1)?.label;
  if (!label) {
    return null;
  }
  return <PageHeading>{label}</PageHeading>;
};

const breadcrumbItemClassName = ({
  isLast,
  isImmediateParent,
  capParent,
}: {
  isLast: boolean;
  isImmediateParent: boolean;
  capParent: boolean;
}) => {
  if (isLast) {
    return "min-w-0 flex-1";
  }
  if (isImmediateParent) {
    return capParent ? "min-w-0 max-w-1/2 shrink" : "min-w-0 shrink";
  }
  return "hidden shrink-0 md:block";
};
