import { webcrypto } from "node:crypto";
import {
  ATTRIBUTION_PROTOCOL_VERSION,
  Collection,
  Completeness,
  Outcome,
  UnitKind,
  UsageKind,
} from "@repo/api/src/types/attribution-v1/constants";
import {
  decodeAttributionPage,
  verifyCompleteStage,
} from "@repo/api/src/types/attribution-v1/envelope";
import { WorkClass } from "@repo/api/src/types/attribution-v1/transport";
import { Harness } from "@repo/attribution-engine/model";
import { deriveAttributionSession } from "@repo/attribution-engine/session";
import { buildAttributionResult } from "@repo/attribution-engine/wire-v1";
import { describe, expect, it, vi } from "vitest";
import {
  AttributionDelivery,
  uploadAttributionResult,
} from "../src/main/attribution/attribution-upload.js";

function fixture() {
  return deriveAttributionSession({
    harness: Harness.Claude,
    lines: [
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-12-05T15:00:00.000Z",
        sessionId: "test-session",
        requestId: "request-1",
        message: {
          id: "assistant-1",
          model: "test-model",
          role: "assistant",
          content: [{ type: "text", text: "Done" }],
          usage: { input_tokens: 12, output_tokens: 3 },
        },
      }),
    ],
  });
}

async function wireResult() {
  return buildAttributionResult(await fixture(), {
    sessionId: "test-session",
    extentBytes: 512,
    inputRevision: 1,
  });
}

const sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await webcrypto.subtle.digest("SHA-256", bytes));

const credentials = {
  targetId: "test-target",
  getApiOrigin: () => "http://unit.test",
  getAccessToken: () => Promise.resolve("fixture-token"),
  isStillEligible: () => true,
};

const expectedOffer = {
  senderId: credentials.targetId,
  sessionId: "test-session",
  generation: 3,
  extentBytes: 512,
  inputRevision: 1,
  stamp: { modelVersion: 1, switchSet: "m13" },
  rowDigest: "7d41dbc509c2208287df6765d728abff609b1f5b5802f0da8b411d5b0c54833b",
  resultDigest:
    "fe74f75b35e13dfcd0eb9da9a010b0f75fed80f02f5bf69e9980d5b605b87fe0",
  pageLayoutId:
    "28204adee5a381d9bab92ddfd4eef6d0e3ee72c8e38a6e43f31d5c279f5cc6e0",
};

describe("M13 Desktop attribution publication", () => {
  it("projects measured rebuilds without charging the request twice", async () => {
    const sessionId = "rebuild-session";
    const engine = await deriveAttributionSession({
      harness: Harness.Claude,
      lines: [6, 7].map((units, index) =>
        JSON.stringify({
          type: "assistant",
          sessionId,
          timestamp: new Date(
            Date.UTC(2026, 11, 5, 15, 0, index)
          ).toISOString(),
          requestId: `request-${index}`,
          message: {
            id: `assistant-${index}`,
            model: "test-model",
            usage: {
              input_tokens: 12,
              output_tokens: 3,
              cache_creation_input_tokens: units,
            },
          },
        })
      ),
    });
    const wire = buildAttributionResult(engine, {
      sessionId,
      extentBytes: 512,
      inputRevision: 1,
    });
    expect(
      wire.rows.filter((row) => row.collection === Collection.Overhead)
    ).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({
          units: 6,
          priceKey: expect.objectContaining({
            unitKind: UnitKind.CacheWriteUnknown,
          }),
        }),
      }),
    ]);
    expect(
      wire.rows.flatMap((row) =>
        row.collection === Collection.DailyTotals &&
        row.payload.priceKey.unitKind === UnitKind.CacheWriteUnknown
          ? [row.payload.units]
          : []
      )
    ).toEqual([6, 7]);
    expect(wire.rows).toContainEqual(
      expect.objectContaining({
        collection: Collection.Allocations,
        payload: expect.objectContaining({
          units: 7,
          priceKey: expect.objectContaining({
            unitKind: UnitKind.CacheWriteUnknown,
          }),
          usageBreakdown: expect.arrayContaining([
            { usageKind: UsageKind.Carry, units: 6, measuredRebuilds: 6 },
          ]),
        }),
      })
    );
  });

  it("publishes measured rows with the engine release and verifies the matching acknowledgement", async () => {
    const result = await wireResult();
    expect(result.manifest.stamp).toEqual({
      modelVersion: 1,
      switchSet: "m13",
    });
    expect(
      result.rows.filter(
        ({ collection }) => collection === Collection.DailyTotals
      )
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          payload: expect.objectContaining({ units: 12 }),
        }),
        expect.objectContaining({
          payload: expect.objectContaining({ units: 3 }),
        }),
      ])
    );
    expect(result.rows).toContainEqual(
      expect.objectContaining({
        collection: Collection.Allocations,
        payload: expect.objectContaining({
          units: 12,
          usageBreakdown: [{ usageKind: UsageKind.Own, units: 12 }],
        }),
      })
    );
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json({
          protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
          maxPlainBytes: 4096,
          maxEncodedBytes: 4096,
          resets: [{ sessionId: result.manifest.sessionId, generation: 3 }],
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
          outcome: Outcome.Accepted,
          ...expectedOffer,
        })
      );
    await expect(
      uploadAttributionResult(result, { ...credentials, fetch })
    ).resolves.toBe(AttributionDelivery.Accepted);
    expect(fetch).toHaveBeenCalledTimes(2);
    const page = decodeAttributionPage(
      new TextEncoder().encode(String(fetch.mock.calls[1]?.[1]?.body))
    );
    expect(page.envelope).toMatchObject({
      ...expectedOffer,
      protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
      workClass: WorkClass.Live,
      pageIndex: 0,
      pageCount: 1,
      firstRowOrdinal: 0,
    });
    const verified = await verifyCompleteStage([page], sha256);
    expect(verified.ordered).toHaveLength(9);
  });

  it("retains main and advisor usage when the advisor's full prompt tokens are unavailable", async () => {
    const derived = await deriveAttributionSession({
      harness: Harness.Claude,
      lines: [
        JSON.stringify({
          type: "assistant",
          sessionId: "test-session",
          message: {
            id: "main-request",
            model: "test-model",
            content: [{ type: "text", text: "Done" }],
            usage: {
              input_tokens: 12,
              output_tokens: 5,
              iterations: [
                {
                  type: "advisor_message",
                  model: "advisor-model",
                  usage: { output_tokens: 3 },
                },
              ],
            },
          },
        }),
      ],
    });
    const result = buildAttributionResult(derived, {
      sessionId: "test-session",
      extentBytes: 512,
      inputRevision: 1,
    });
    expect(result.manifest.completeness).toBe(Completeness.Incomplete);
    expect(result.manifest.collections).not.toContain(
      Collection.RequestPricing
    );
    expect(
      result.rows
        .filter((row) => row.collection === Collection.DailyTotals)
        .map(({ payload }) => ({
          units: payload.units,
          model: payload.priceKey.model,
          kind: payload.priceKey.unitKind,
        }))
    ).toEqual([
      { units: 12, model: "test-model", kind: UnitKind.Input },
      { units: 5, model: "test-model", kind: UnitKind.Output },
      { units: 3, model: "advisor-model", kind: UnitKind.Output },
    ]);
  });

  it("does not post a result when negotiation reaches a server without the endpoint", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(new Response(null, { status: 404 }));
    await expect(
      uploadAttributionResult(await wireResult(), { ...credentials, fetch })
    ).resolves.toBe(AttributionDelivery.Unavailable);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[1]?.method).toBe("GET");
  });
});
