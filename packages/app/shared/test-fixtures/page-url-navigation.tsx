import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { type ComponentType, type ReactNode, useEffect, useState } from "react";

export function PageUrlNavigation({ children }: { children: ReactNode }) {
  const [{ adapter }] = useState(() =>
    createMemoryNavigation({
      initialPath: `${globalThis.window.location.pathname}${globalThis.window.location.search}`,
    })
  );
  return (
    <NavigationProvider adapter={adapter}>
      <PageUrlFollower />
      {children}
    </NavigationProvider>
  );
}

export function withPageUrlNavigation(
  Wrapper: ComponentType<{ children: ReactNode }>
) {
  return function PageUrlWrapper({ children }: { children: ReactNode }) {
    return (
      <Wrapper>
        <PageUrlNavigation>{children}</PageUrlNavigation>
      </Wrapper>
    );
  };
}

function PageUrlFollower() {
  const path = usePath();
  const search = useSearchParamsValue().toString();
  useEffect(() => {
    globalThis.window.history.replaceState(
      {},
      "",
      `${path}${search ? `?${search}` : ""}`
    );
  }, [path, search]);
  return null;
}
