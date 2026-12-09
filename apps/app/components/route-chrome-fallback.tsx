"use client";

import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import {
  type BreadcrumbEntry,
  Header,
} from "@/app/(authenticated)/components/header";

type RouteChromeFallbackProps = {
  readonly breadcrumbs: BreadcrumbEntry[];
};

export function RouteChromeFallback({ breadcrumbs }: RouteChromeFallbackProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header breadcrumbs={breadcrumbs} />
      <div aria-hidden className="flex min-h-0 flex-1 flex-col gap-3 p-4">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-full w-full" />
      </div>
    </div>
  );
}
