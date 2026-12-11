import { describe, expect, it } from "vitest";
import {
  DOC_SYNC_OWNERS_PATH,
  docSyncOwnerInternalPath,
  docSyncOwnerSocketPath,
  ownersResponseSchema,
  stripDocSyncOwnerInternalPrefix,
} from "../doc-sync-internal";
import { docSyncTokenResponseSchema } from "../protocol";

describe("owner addresses (ISS-13642)", () => {
  it("builds a slot's socket path", () => {
    expect(docSyncOwnerSocketPath(3)).toBe("/o/3");
  });

  it("keeps the /internal/ prefix on a slot's command path", () => {
    expect(docSyncOwnerInternalPath("/internal/documents/x/text", 2)).toBe(
      "/internal/o/2/documents/x/text"
    );
  });

  it("strips exactly what docSyncOwnerInternalPath adds", () => {
    for (const path of [
      "/internal/documents/x/text",
      "/internal/revoke",
      DOC_SYNC_OWNERS_PATH,
    ]) {
      expect(
        stripDocSyncOwnerInternalPrefix(docSyncOwnerInternalPath(path, 12))
      ).toBe(path);
    }
  });

  it("leaves a path without a slot prefix alone", () => {
    expect(stripDocSyncOwnerInternalPrefix("/internal/documents/o/2/x")).toBe(
      "/internal/documents/o/2/x"
    );
    expect(stripDocSyncOwnerInternalPrefix("/health")).toBe("/health");
  });

  it("reads an owner list and refuses a negative slot", () => {
    expect(
      ownersResponseSchema.parse({ owners: [{ slot: 0, draining: false }] })
    ).toEqual({ owners: [{ slot: 0, draining: false }] });
    expect(
      ownersResponseSchema.safeParse({
        owners: [{ slot: -1, draining: false }],
      }).success
    ).toBe(false);
  });
});

describe("the token response's ownerUrl", () => {
  const base = { token: "t", expiresAt: 1, url: "wss://doc-sync.example" };

  it("is optional, so a response from an API that predates it still parses", () => {
    expect(docSyncTokenResponseSchema.parse(base)).toEqual(base);
  });

  it("reads as absent when malformed, rather than failing the token", () => {
    expect(
      docSyncTokenResponseSchema.parse({ ...base, ownerUrl: 7 }).ownerUrl
    ).toBeUndefined();
  });

  it("carries a valid value through", () => {
    expect(
      docSyncTokenResponseSchema.parse({
        ...base,
        ownerUrl: "wss://doc-sync.example/o/1",
      }).ownerUrl
    ).toBe("wss://doc-sync.example/o/1");
  });
});
