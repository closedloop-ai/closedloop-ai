import { createTestQueryClient } from "@repo/app/shared/test-utils";
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

export function withDashboardQueryClient(
  children: ReactNode,
  client?: QueryClient
) {
  return (
    <QueryClientProvider client={client ?? createTestQueryClient()}>
      {children}
    </QueryClientProvider>
  );
}
