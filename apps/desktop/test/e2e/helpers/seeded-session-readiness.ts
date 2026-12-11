import { expect, type Page } from "@playwright/test";
import { TRANSIENT_DB_HOST_ERROR_SIGNATURES } from "../../../src/shared/transient-db-host-error.js";

export const SEEDED_SESSION_GATE_TIMEOUT_MS = 30_000;

type SeededSessionWindow = Window & {
  desktopApi?: {
    agentSessionsApi?: {
      detail: (id: string) => Promise<unknown | null>;
    };
  };
};

export async function waitForSeededSession(
  page: Page,
  sessionId: string
): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          async ({ id, transientSignatures }) => {
            const desktopApi = (window as SeededSessionWindow).desktopApi;
            if (!desktopApi?.agentSessionsApi) {
              return "missing";
            }
            try {
              const detail = await desktopApi.agentSessionsApi.detail(id);
              return detail ? "ready" : "loading";
            } catch (error) {
              const message = (
                error instanceof Error ? error.message : String(error)
              ).toLowerCase();
              if (
                message.includes("no handler registered") ||
                transientSignatures.some((signature) =>
                  message.includes(signature)
                )
              ) {
                return "registering";
              }
              throw error;
            }
          },
          {
            id: sessionId,
            transientSignatures: TRANSIENT_DB_HOST_ERROR_SIGNATURES,
          }
        ),
      {
        message: `Seeded session ${sessionId} never landed in the local store.`,
        timeout: SEEDED_SESSION_GATE_TIMEOUT_MS,
      }
    )
    .toBe("ready");
}
