import { Duplex } from "node:stream";
import type { onUpgradePayload } from "@hocuspocus/server";
import { describe, expect, it } from "vitest";
import { refuseDisallowedOrigin } from "../auth/connection-hooks";

const ALLOWED_ORIGIN = "https://app.example.test";

function upgrade(origin: string | undefined) {
  const written: string[] = [];
  const socket = new Duplex({
    read: () => undefined,
    write: (chunk, _encoding, done) => {
      written.push(String(chunk));
      done();
    },
  });
  const value = {
    request: { headers: origin === undefined ? {} : { origin } },
    socket,
  } as unknown as Pick<onUpgradePayload, "request" | "socket">;
  return { value, socket, written };
}

describe("refuseDisallowedOrigin", () => {
  const hook = refuseDisallowedOrigin([ALLOWED_ORIGIN]);

  it("admits an allowed Origin without touching the socket", async () => {
    const { value, socket, written } = upgrade(ALLOWED_ORIGIN);

    await expect(hook(value)).resolves.toBeUndefined();
    expect(written).toEqual([]);
    expect(socket.destroyed).toBe(false);
  });

  it("admits an upgrade with no Origin", async () => {
    const { value, socket, written } = upgrade(undefined);

    await expect(hook(value)).resolves.toBeUndefined();
    expect(written).toEqual([]);
    expect(socket.destroyed).toBe(false);
  });

  it("answers a disallowed Origin 403, closes the half-open socket, and rejects with no value", async () => {
    const { value, socket, written } = upgrade("https://evil.example.test");

    await expect(hook(value)).rejects.toBeUndefined();
    await new Promise((resolve) => setImmediate(resolve));
    expect(written).toEqual([
      "HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
    ]);
    expect(socket.destroyed).toBe(true);
  });
});
