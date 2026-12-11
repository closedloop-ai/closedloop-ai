import type { SessionsRememberedFields } from "@repo/app/agents/lib/sessions-remembered-fields";
import type { RememberedStored } from "@repo/app/shared/remembered-view/remembered-view-policy";
import type { RememberedViewStore } from "@repo/app/shared/remembered-view/remembered-view-stores";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import type { ReactNode } from "react";

/**
 * The remembered-view store a mocked `useSessionsViewState` hands the view
 * (PLN-2273 Step 11): `stored` is what the saved view holds of the Sessions
 * list's remembered options, and a gesture's write goes nowhere.
 */
export function sessionsRememberedStore(
  stored: RememberedStored<SessionsRememberedFields> = {}
): RememberedViewStore<SessionsRememberedFields> {
  return { isReady: true, stored, write: () => undefined };
}

/** One store per suite, so a mocked view state keeps a stable identity. */
export const EMPTY_SESSIONS_REMEMBERED_STORE = sessionsRememberedStore();

/**
 * Wraps the view in a navigation adapter opened at `/sessions?<search>`: the
 * remembered view reads a link off the adapter, not off the mocked
 * `useSearchParamsValue` (PLN-2273 Step 11).
 */
export function sessionsListRoute(
  search: string
): (children: ReactNode) => ReactNode {
  const { adapter } = createMemoryNavigation({
    initialPath: search ? `/sessions?${search}` : "/sessions",
  });
  return (children) => (
    <NavigationProvider adapter={adapter}>{children}</NavigationProvider>
  );
}
