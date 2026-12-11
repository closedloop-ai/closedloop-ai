import {
  GRID_PREFERENCE_CONTRACT_VERSION,
  GridPreferenceGridKey,
  GridPreferenceKind,
  GridPreferenceReadStatus,
  GridPreferenceScopeKey,
  GridPreferenceWriteStatus,
} from "@repo/api/src/types/grid-preferences";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import type { ApiAdapter } from "../../api/api-adapter";
import { ApiAdapterProvider } from "../../api/provider";
import { AuthAdapterProvider } from "../../auth/provider";
import { createStaticAuthAdapter } from "../../auth/static-auth-adapter";
import { FeatureFlagAdapterProvider } from "../../feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../feature-flags/static-feature-flag-adapter";
import { useGridPreferenceRemote } from "../use-grid-preference-remote";

export const STORAGE_KEY = "sessions:saved-view:web:u:user-1";
export const DEFAULT_ORG_ID = "org-1";
export const LOCAL_VIEW = JSON.stringify({ sortDir: "desc", sortKey: "date" });
export const SERVER_VIEW = { sortDir: "asc", sortKey: "name" };

export type Call = {
  method: string;
  path: string;
  body: unknown;
  keepalive?: boolean;
};

export function createTransport(
  respond: (call: Call) => { status: number; body: unknown }
) {
  const calls: Call[] = [];
  const adapter: ApiAdapter = {
    fetch: (input, init) => {
      const url = new URL(String(input));
      const call: Call = {
        body:
          init?.body === undefined ? undefined : JSON.parse(String(init.body)),
        method: init?.method ?? "GET",
        path: `${url.pathname}${url.search}`,
        ...(init?.keepalive ? { keepalive: true } : {}),
      };
      calls.push(call);
      const { status, body } = respond(call);
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          headers: { "content-type": "application/json" },
          status,
        })
      );
    },
    resolveApiOrigin: () => "https://api.test",
  };
  return { adapter, calls };
}

export function foundBody(value: Record<string, unknown>, revision: number) {
  return {
    data: {
      contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
      preference: {
        contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
        createdAt: "2026-09-11T00:00:00.000Z",
        gridKey: GridPreferenceGridKey.Sessions,
        preferenceKind: GridPreferenceKind.ViewState,
        revision,
        scopeKey: GridPreferenceScopeKey.Default,
        updatedAt: "2026-09-11T00:00:00.000Z",
        value,
      },
      status: GridPreferenceReadStatus.Found,
    },
    success: true,
  };
}

export function missingBody() {
  return {
    data: {
      contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
      selector: {
        gridKey: GridPreferenceGridKey.Sessions,
        preferenceKind: GridPreferenceKind.ViewState,
        scopeKey: GridPreferenceScopeKey.Default,
      },
      status: GridPreferenceReadStatus.Missing,
    },
    success: true,
  };
}

export function storedBody(value: Record<string, unknown>, revision: number) {
  const found = foundBody(value, revision);
  return {
    data: {
      contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
      preference: found.data.preference,
      status: GridPreferenceWriteStatus.Stored,
    },
    success: true,
  };
}

export function createHeldReadTransport(postBody: unknown) {
  const calls: Call[] = [];
  let release: ((body: unknown) => void) | null = null;
  const adapter: ApiAdapter = {
    fetch: (input, init) => {
      const method = init?.method ?? "GET";
      const url = new URL(String(input));
      calls.push({
        body:
          init?.body === undefined ? undefined : JSON.parse(String(init.body)),
        method,
        path: `${url.pathname}${url.search}`,
      });
      if (method === "GET") {
        return new Promise<Response>((resolve) => {
          release = (body) => resolve(jsonResponse(200, body));
        });
      }
      return Promise.resolve(jsonResponse(200, postBody));
    },
    resolveApiOrigin: () => "https://api.test",
  };
  return {
    adapter,
    calls,
    releaseRead: (body: unknown) => release?.(body),
  };
}

export function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });
}

export function renderMovableRemote(
  adapter: ApiAdapter,
  identity: { orgId?: string; userId: string | null }
) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiAdapterProvider adapter={adapter}>
      <AuthAdapterProvider
        adapter={createStaticAuthAdapter({
          isLoaded: true,
          orgId: identity.orgId ?? DEFAULT_ORG_ID,
          userId: identity.userId,
        })}
      >
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({
            enabledFlags: [],
          })}
        >
          {children}
        </FeatureFlagAdapterProvider>
      </AuthAdapterProvider>
    </ApiAdapterProvider>
  );
  return renderHook(
    () =>
      useGridPreferenceRemote({
        gridKey: GridPreferenceGridKey.Sessions,
        scopeKey: GridPreferenceScopeKey.Default,
        storageKey: STORAGE_KEY,
      }),
    { wrapper }
  );
}

export function renderRemote(
  adapter: ApiAdapter,
  options?: { userId?: string | null }
) {
  const userId = options?.userId === undefined ? "user-1" : options.userId;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiAdapterProvider adapter={adapter}>
      <AuthAdapterProvider
        adapter={createStaticAuthAdapter({ isLoaded: true, userId })}
      >
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({
            enabledFlags: [],
          })}
        >
          {children}
        </FeatureFlagAdapterProvider>
      </AuthAdapterProvider>
    </ApiAdapterProvider>
  );
  return renderHook(
    () =>
      useGridPreferenceRemote({
        gridKey: GridPreferenceGridKey.Sessions,
        scopeKey: GridPreferenceScopeKey.Default,
        storageKey: STORAGE_KEY,
      }),
    { wrapper }
  );
}

export function writes(calls: Call[]) {
  return calls.filter((call) => call.method === "POST");
}
