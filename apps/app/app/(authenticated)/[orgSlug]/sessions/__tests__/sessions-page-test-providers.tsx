import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { sessionsPageNavigationAdapter } from "../../../__tests__/sessions-page-test-helpers";

export function SessionsPageTestProviders({
  children,
}: {
  children: ReactNode;
}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <AppCoreStoryProviders navigationAdapter={sessionsPageNavigationAdapter()}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </AppCoreStoryProviders>
  );
}
