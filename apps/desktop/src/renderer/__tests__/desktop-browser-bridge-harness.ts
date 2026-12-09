import { vi } from "vitest";
import { desktopBrowserBridgeEvent } from "../../shared/desktop-browser-bridge-contract.mjs";
import {
  connectDesktopBrowserBridgeClient,
  connectDesktopBrowserBridgeHost,
} from "../desktop-browser-bridge";
import { selectReadOnlyDesktopApi } from "../desktop-browser-bridge-projection";
import {
  currentSocket,
  type FakeBridgeSocket,
  openedSockets,
} from "./desktop-browser-bridge-fake-socket";

export const readManifest = {
  entries: { getSettings: { kind: "method" } },
  kind: "object",
} as const;

export const subscriptionManifest = {
  entries: { onDbChanged: { kind: "method" } },
  kind: "object",
} as const;

export const OVER_LIMIT_PAYLOAD_LENGTH = 3 * 1024 * 1024;

const PENDING = Symbol("pending");

export function createHostApiStub(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  const method = () => () => Promise.resolve(undefined);
  const group = (names: readonly string[]): Record<string, unknown> =>
    Object.fromEntries(names.map((name) => [name, method()]));

  return {
    agentSessionsApi: group([
      "analytics",
      "detail",
      "eventsPage",
      "list",
      "listGroups",
      "listPage",
      "pageData",
      "usage",
    ]),
    branchesApi: group(["analytics", "detail", "list", "trace", "usage"]),
    cloudApiFetch: method(),
    db: group([
      "getAgentHierarchy",
      "getAgents",
      "getAnalytics",
      "getDashboardSummary",
      "getEventCountByType",
      "getEventFeed",
      "getEvents",
      "getEventsWithSession",
      "getInsights",
      "getKanbanPages",
      "getPrList",
      "getPrSessions",
      "getPrStats",
      "getSession",
      "getSessionDetails",
      "getSessions",
      "getSessionsPage",
      "getSessionsWithDetails",
      "getTokenAnalytics",
    ]),
    macOSMajorVersion: 15,
    platform: "darwin",
    ...group([
      "getAllFlags",
      "getDesktopAuthState",
      "getDesktopIdentity",
      "getGitHubIntegrationStatus",
      "getRuntimeStatus",
      "getSettings",
      "getSyncConsentRecord",
      "onDbChanged",
      "onDesktopAuthStateChanged",
      "onFlagsChanged",
      "onSyncConsentRecordChanged",
    ]),
    ...overrides,
  };
}

export function cloudRelayFor(
  cloudApiFetch: (...args: unknown[]) => unknown
): (request: unknown) => Promise<unknown> {
  return selectReadOnlyDesktopApi(createHostApiStub({ cloudApiFetch }))
    .cloudApiFetch as (request: unknown) => Promise<unknown>;
}

export function issueLaunchToken(token: string): void {
  globalThis.history.replaceState(
    null,
    "",
    `/design-system/browser.html?closedloopBridgeToken=${token}`
  );
}

export function resetBridgeDocument(token: string): void {
  openedSockets.length = 0;
  vi.stubEnv("VITE_DESKTOP_BROWSER_BRIDGE_ENABLED", "1");
  globalThis.sessionStorage.clear();
  issueLaunchToken(token);
}

export function connectFakeHost(overrides: Record<string, unknown> = {}): {
  disconnect: () => void;
  socket: FakeBridgeSocket;
} {
  const disconnect = connectDesktopBrowserBridgeHost(
    createHostApiStub(overrides)
  );
  const socket = currentSocket();
  socket.deliver("connect", undefined);
  return { disconnect, socket };
}

export async function connectFakeClient(
  manifest: unknown
): Promise<Record<string, unknown>> {
  const connecting = connectDesktopBrowserBridgeClient();
  const socket = currentSocket();
  socket.deliver("connect", undefined);
  socket.deliver(desktopBrowserBridgeEvent.manifest, manifest);
  return (await connecting) as Record<string, unknown>;
}

export async function connectReadClient(): Promise<{
  read: (...args: unknown[]) => Promise<unknown>;
  socket: FakeBridgeSocket;
}> {
  const desktopApi = await connectFakeClient(readManifest);
  return {
    read: desktopApi.getSettings as (...args: unknown[]) => Promise<unknown>,
    socket: currentSocket(),
  };
}

export async function connectSubscribingClient(): Promise<{
  socket: FakeBridgeSocket;
  subscribe: (listener: (...args: unknown[]) => void) => () => void;
}> {
  const desktopApi = await connectFakeClient(subscriptionManifest);
  return {
    socket: currentSocket(),
    subscribe: desktopApi.onDbChanged as (
      listener: (...args: unknown[]) => void
    ) => () => void,
  };
}

export async function isStillPending(
  promise: Promise<unknown>
): Promise<boolean> {
  const winner = await Promise.race([promise, Promise.resolve(PENDING)]);
  return winner === PENDING;
}
