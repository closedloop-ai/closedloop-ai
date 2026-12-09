import { vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import type { DesktopAuthState } from "../../../types/desktop-api";

export const DESKTOP_TEST_AUTH: DesktopAuthState = {
  status: DesktopAuthStatus.Authenticated,
  userId: "user-1",
  organizationId: "org-1",
};

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

export function setupDesktopAppCoreApi(
  respond: (path: string, current: DesktopAuthState) => unknown,
  initial: DesktopAuthState = DESKTOP_TEST_AUTH
) {
  const listeners = new Set<(state: DesktopAuthState) => void>();
  let current = initial;
  const cloudApiFetch = vi.fn(async (request: { path: string }) => ({
    kind: "response" as const,
    status: 200,
    statusText: "OK",
    headers: [["content-type", "application/json"]] as [string, string][],
    bodyText: JSON.stringify({
      success: true,
      data: respond(request.path, current),
    }),
  }));
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      cloudApiFetch,
      getDesktopAuthState: vi.fn(() => Promise.resolve(initial)),
      onDesktopAuthStateChanged: vi.fn(
        (listener: (state: DesktopAuthState) => void) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        }
      ),
    },
  });
  return {
    cloudApiFetch,
    push(state: DesktopAuthState) {
      current = state;
      for (const listener of listeners) {
        listener(state);
      }
    },
  };
}

export function restoreDesktopApi(): void {
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
}

export function forceOnline(value: boolean): () => void {
  const original = Object.getOwnPropertyDescriptor(window.navigator, "onLine");
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value,
  });
  return () => {
    if (original) {
      Object.defineProperty(window.navigator, "onLine", original);
    } else {
      Reflect.deleteProperty(window.navigator, "onLine");
    }
  };
}
