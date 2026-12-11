import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import type { NavigationAdapter } from "@repo/navigation/navigation-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import type { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";

export function createRouteWrapper(
  adapter: NavigationAdapter,
  queryClient: QueryClient = createTestQueryClient()
) {
  const QueryWrapper = createWrapperWithClient(queryClient);
  return ({ children }: { children: ReactNode }) => (
    <NavigationProvider adapter={adapter}>
      <QueryWrapper>{children}</QueryWrapper>
    </NavigationProvider>
  );
}

export function createMemoryRouteWrapper(initialPath = "/") {
  const navigation = createMemoryNavigation({ initialPath });
  const queryClient = createTestQueryClient();
  return {
    navigation,
    queryClient,
    wrapper: createRouteWrapper(navigation.adapter, queryClient),
  };
}
