import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { type ReactNode, useState } from "react";

export function DocumentVersionNavigation({
  path,
  version,
  children,
}: {
  path: string;
  version?: number;
  children: ReactNode;
}) {
  const [navigation] = useState(() =>
    createMemoryNavigation({
      initialPath: version === undefined ? path : `${path}?version=${version}`,
    })
  );
  return (
    <NavigationProvider adapter={navigation.adapter}>
      {children}
    </NavigationProvider>
  );
}
