import type { Connection, Document, Hocuspocus } from "@hocuspocus/server";
import { log } from "@repo/observability/log";
import { createRevocations } from "@repo/realtime-contract/revocations";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createConnectionControl } from "../commands/connection-control";
import { DOCUMENT_NAME, ORG, USER_ID } from "../test-support/test-tokens";

afterEach(() => {
  vi.restoreAllMocks();
});

function fakeConnection(context: unknown) {
  const close = vi.fn();
  const socketClose = vi.fn();
  const connection = {
    context,
    close,
    webSocket: { close: socketClose },
  } as unknown as Connection;
  return { connection, close, socketClose };
}

function controlOver(connections: Connection[]) {
  const document = {
    getConnections: () => connections,
  } as unknown as Document;
  const hocuspocus = {
    documents: new Map([[DOCUMENT_NAME, document]]),
  } as unknown as Pick<Hocuspocus, "documents">;
  return createConnectionControl({
    hocuspocus,
    revocations: createRevocations(),
  });
}

const VALID_CONTEXT = { userId: USER_ID, orgId: ORG, tokenIssuedAt: 1 };

describe("revoke by user or org", () => {
  it.each([
    { name: "user", target: { userId: USER_ID } },
    { name: "org", target: { orgId: ORG } },
  ])(
    "closes a connection whose context names the $name, and never one whose context fails to parse",
    async ({ target }) => {
      vi.spyOn(log, "info").mockImplementation(() => undefined);
      const matching = fakeConnection(VALID_CONTEXT);
      const noContext = fakeConnection(undefined);
      const partial = fakeConnection({ userId: USER_ID, orgId: ORG });
      const control = controlOver([
        noContext.connection,
        partial.connection,
        matching.connection,
      ]);

      const result = await control.revoke(target);

      expect(result).toEqual({ closedConnections: 1, appendFailed: false });
      expect(matching.close).toHaveBeenCalledTimes(1);
      expect(matching.socketClose).toHaveBeenCalledTimes(1);
      expect(noContext.close).not.toHaveBeenCalled();
      expect(partial.close).not.toHaveBeenCalled();
    }
  );

  it("leaves a connection of another user and another org open", async () => {
    vi.spyOn(log, "info").mockImplementation(() => undefined);
    const other = fakeConnection({
      userId: "someone-else",
      orgId: "other-org",
      tokenIssuedAt: 1,
    });
    const control = controlOver([other.connection]);

    await expect(control.revoke({ userId: USER_ID })).resolves.toEqual({
      closedConnections: 0,
      appendFailed: false,
    });
    await expect(control.revoke({ orgId: ORG })).resolves.toEqual({
      closedConnections: 0,
      appendFailed: false,
    });
    expect(other.close).not.toHaveBeenCalled();
  });
});
