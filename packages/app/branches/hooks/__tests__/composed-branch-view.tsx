import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { type ReactNode, useState } from "react";
import { useUrlSyncedBranchServerState } from "../use-branch-filter-state";
import { useBranchViewState } from "../use-branch-view-state";

export function useComposedBranchView(persistKey: string, approved = true) {
  const view = useBranchViewState(persistKey, approved);
  const server = useUrlSyncedBranchServerState({
    remembered: view.remembered,
  });
  return { server, view };
}

export function BranchesMemoryNavigation({
  children,
  path = "/branches",
}: {
  children: ReactNode;
  path?: string;
}) {
  const [navigation] = useState(() =>
    createMemoryNavigation({ initialPath: path })
  );
  return (
    <NavigationProvider adapter={navigation.adapter}>
      {children}
    </NavigationProvider>
  );
}
