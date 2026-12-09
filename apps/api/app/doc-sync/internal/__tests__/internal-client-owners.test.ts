import { log } from "@repo/observability/log";
import {
  DOC_SYNC_OWNERS_PATH,
  DOC_SYNC_REVOKE_PATH,
} from "@repo/realtime-contract/doc-sync-internal";
import { getVercelOidcToken } from "@vercel/oidc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONFIG,
  json,
  OIDC_TOKEN,
  sent,
} from "@/__tests__/support/doc-sync/internal/internal-client.test-fixtures";
import { ownerSlotFor } from "../../owner/owner-routing";
import { createDocSyncInternalClient } from "../internal-client";

vi.mock("@vercel/oidc", () => ({ getVercelOidcToken: vi.fn() }));

const ROOM = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b:artifact:PRD-42";
const OWNERS = [
  { slot: 0, draining: false },
  { slot: 1, draining: false },
  { slot: 2, draining: true },
];
const OWNER_SLOT = ownerSlotFor(ROOM, OWNERS);
const TARGET = { userId: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b" };

function routed(answers: Record<string, () => Response>) {
  return vi.fn((url: URL | RequestInfo) => {
    const path = new URL(String(url)).pathname;
    const answer = answers[path];
    return answer
      ? Promise.resolve(answer())
      : Promise.reject(new Error(`unexpected ${path}`));
  });
}

beforeEach(() => {
  vi.spyOn(log, "warn").mockImplementation(() => undefined);
  vi.spyOn(log, "error").mockImplementation(() => undefined);
  vi.mocked(getVercelOidcToken).mockReset().mockResolvedValue(OIDC_TOKEN);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("with owner routing off", () => {
  it("asks for no owner list and sends a command to the plain path", async () => {
    const fetch = routed({
      [`/internal/documents/${ROOM}/text`]: () => json(200, { text: "x" }),
    });
    const client = createDocSyncInternalClient({ config: CONFIG, fetch });

    await client.readText(ROOM);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await client.listOwners()).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("with owner routing on", () => {
  it("sends a document command to the owner of that document", async () => {
    const fetch = routed({
      [DOC_SYNC_OWNERS_PATH]: () => json(200, { owners: OWNERS }),
      [`/internal/o/${OWNER_SLOT}/documents/${ROOM}/text`]: () =>
        json(200, { text: "owned" }),
    });
    const client = createDocSyncInternalClient({
      config: CONFIG,
      fetch,
      ownerRouting: true,
    });

    await expect(client.readText(ROOM)).resolves.toEqual({
      ok: true,
      value: { text: "owned" },
    });
    expect(sent(fetch, 1).url).toBe(
      `${CONFIG.url}/internal/o/${OWNER_SLOT}/documents/${ROOM}/text`
    );
  });

  it("falls back to the plain path when the owner list cannot be read", async () => {
    const fetch = routed({
      [DOC_SYNC_OWNERS_PATH]: () => json(503, {}),
      [`/internal/documents/${ROOM}/text`]: () => json(200, { text: "any" }),
    });
    const client = createDocSyncInternalClient({
      config: CONFIG,
      fetch,
      ownerRouting: true,
    });

    await expect(client.readText(ROOM)).resolves.toEqual({
      ok: true,
      value: { text: "any" },
    });
  });

  it("sends a revoke to every owner that is not draining, and adds up what they closed", async () => {
    const fetch = routed({
      [DOC_SYNC_OWNERS_PATH]: () => json(200, { owners: OWNERS }),
      "/internal/o/0/revoke": () => json(200, { closedConnections: 1 }),
      "/internal/o/1/revoke": () => json(200, { closedConnections: 2 }),
    });
    const client = createDocSyncInternalClient({
      config: CONFIG,
      fetch,
      ownerRouting: true,
    });

    await expect(client.revoke(TARGET)).resolves.toEqual({
      ok: true,
      value: { closedConnections: 3 },
    });
    expect(fetch).not.toHaveBeenCalledWith(
      expect.stringContaining("/internal/o/2/"),
      expect.anything()
    );
  });

  it("fails the revoke when any owner refuses it, so the caller retries all of them", async () => {
    const fetch = routed({
      [DOC_SYNC_OWNERS_PATH]: () => json(200, { owners: OWNERS }),
      "/internal/o/0/revoke": () => json(200, { closedConnections: 1 }),
      "/internal/o/1/revoke": () => json(503, {}),
    });
    const client = createDocSyncInternalClient({
      config: CONFIG,
      fetch,
      ownerRouting: true,
    });

    const result = await client.revoke(TARGET);

    expect(result.ok).toBe(false);
  });

  it("fails the revoke, sending it nowhere, when the owner list cannot be read", async () => {
    const fetch = routed({
      [DOC_SYNC_OWNERS_PATH]: () => json(503, {}),
      [DOC_SYNC_REVOKE_PATH]: () => json(200, { closedConnections: 1 }),
    });
    const client = createDocSyncInternalClient({
      config: CONFIG,
      fetch,
      ownerRouting: true,
    });

    const result = await client.revoke(TARGET);

    expect(result.ok).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
