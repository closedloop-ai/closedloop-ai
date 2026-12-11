"use client";

import type { NavigationAdapter } from "@repo/navigation/navigation-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { type ReactNode, Suspense } from "react";

export function PreviewNavigationHost({
  adapter,
  children,
}: {
  adapter: NavigationAdapter | undefined;
  children: ReactNode;
}) {
  if (adapter === undefined) {
    return children;
  }
  return (
    <NavigationProvider adapter={adapter}>
      <Suspense fallback={null}>{children}</Suspense>
    </NavigationProvider>
  );
}
