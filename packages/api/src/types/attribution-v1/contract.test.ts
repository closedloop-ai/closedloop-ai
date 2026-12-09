import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { DataSyncLevel } from "../data-sync-level.ts";
import { conservesAttribution } from "./conservation.ts";
import {
  ATTRIBUTION_PROTOCOL_VERSION,
  ATTRIBUTION_STAGE_INACTIVITY_MS,
  ATTRIBUTION_UNREAD_RETENTION_MS,
  Collection,
  EligibilityReason,
  ErrorCode,
  Outcome,
  RecipientKind,
} from "./constants.ts";
import { decodeAttributionPage, verifyCompleteStage } from "./envelope.ts";
import { canonicalJson, parseExactJson } from "./exact-json.ts";
import { AttributionFixtureService } from "./fixture-service.ts";
import {
  dailyResultFixture,
  encodeFixture,
  fixtureId,
  localReadFixture,
  pageResultFixture,
  pricedResultFixture,
} from "./fixtures.ts";
import {
  decodeLosslessResult,
  digestResult,
  projectLosslessRows,
  type Sha256,
} from "./lossless-result.ts";
import { recipientKey } from "./primitives.ts";
import {
  attributionShareResponseV1,
  mayUseCachedApiPrice,
  ReadFamily,
} from "./read.ts";
import { projectAllocationReason } from "./reader-projection.ts";
import { attributionResultV1 } from "./result.ts";
import {
  attributionPageV1,
  attributionReplyV1,
  canOfferAttribution,
  compareOffers,
  keptPageCanDecode,
  offerIdentity,
  stageKey,
} from "./transport.ts";

const sha256: Sha256 = async (bytes) =>
  createHash("sha256").update(bytes).digest();

describe("shared attribution v1 result", () => {
  it.each([dailyResultFixture, pricedResultFixture])(
    "accepts producer goldens and conserves usage",
    (result) => {
      const parsed = attributionResultV1.parse(result);
      expect(conservesAttribution(parsed)).toBe(true);
      expect(
        decodeLosslessResult(encodeFixture(result)).identity.sessionId
      ).toBe(fixtureId.Session);
    }
  );

  it("keeps both cache lifetimes and a fee on a request with zero prompt tokens", () => {
    const payloads = pricedResultFixture.rows
      .filter((row) => row.collection === Collection.RequestPricing)
      .map((row) => row.payload);
    expect(payloads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          requestRef: "fixture-fee-only",
          fullPromptTokens: 0,
        }),
        expect.objectContaining({
          requestRef: "fixture-fee-only",
          priceKey: expect.objectContaining({ unitKind: "request_fee" }),
          units: 1,
        }),
        expect.objectContaining({
          priceKey: expect.objectContaining({ unitKind: "cache_write_5m" }),
        }),
        expect.objectContaining({
          priceKey: expect.objectContaining({ unitKind: "cache_write_1h" }),
        }),
      ])
    );
  });

  it("uses repository and ref to distinguish recipients and reserves a generic display for future reasons", () => {
    const [first, second] = dailyResultFixture.rows;
    if (
      first?.collection !== Collection.Allocations ||
      second?.collection !== Collection.Allocations
    ) {
      throw new Error("Expected the tied branch fixture");
    }
    expect(first.payload.recipient).toMatchObject({
      kind: RecipientKind.Branch,
      id: fixtureId.Branch,
    });
    expect(second.payload.recipient).toMatchObject({
      kind: RecipientKind.Branch,
      id: fixtureId.Branch,
    });
    expect(recipientKey(first.payload.recipient)).not.toBe(
      recipientKey(second.payload.recipient)
    );
    expect(first.payload.firstAppearanceOrdinal).toBeLessThan(
      second.payload.firstAppearanceOrdinal
    );
    expect(
      projectAllocationReason(first.payload.reason, new Set(["known"]))
    ).toBeUndefined();
    expect(projectAllocationReason("known", new Set(["known"]))).toBe("known");
  });

  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid measured count %s",
    (units) => {
      const first = dailyResultFixture.rows[0];
      expect(
        attributionResultV1.safeParse({
          ...dailyResultFixture,
          rows: [{ ...first, payload: { ...first?.payload, units } }],
        }).success
      ).toBe(false);
    }
  );

  it("rejects a structurally valid result with contradictory measurements", () => {
    const rows = pricedResultFixture.rows.map((row) =>
      row.collection === Collection.DailyTotals
        ? { ...row, payload: { ...row.payload, units: 0 } }
        : row
    );
    expect(
      conservesAttribution(
        attributionResultV1.parse({ ...pricedResultFixture, rows })
      )
    ).toBe(false);
  });

  it("keeps permitted additive values and independently refuses producer private-field canaries", async () => {
    const clean = decodeLosslessResult(encodeFixture(dailyResultFixture));
    const future = (decimal: string) =>
      new TextEncoder().encode(
        JSON.stringify({
          ...dailyResultFixture,
          rows: dailyResultFixture.rows.map((row, index) =>
            index === 0 ? { ...row, future: "decimal-canary" } : row
          ),
        }).replace('"decimal-canary"', decimal)
      );
    const first = decodeLosslessResult(future("9007199254740993"));
    const second = decodeLosslessResult(future("9007199254740994"));
    expect((await digestResult(first, sha256)).resultDigest).not.toBe(
      (await digestResult(second, sha256)).resultDigest
    );
    expect((await digestResult(clean, sha256)).resultDigest).not.toBe(
      (await digestResult(first, sha256)).resultDigest
    );
    expect(projectLosslessRows(first)[0]?.decoded).toMatchObject({
      collection: Collection.Allocations,
      payload: { units: 1 },
    });
    const raw = first.ordered[0]?.raw;
    expect(raw && canonicalJson(raw)).toContain("9007199254740993e0");

    for (const key of [
      "transcriptText",
      "rawArguments",
      "privateName",
      "otherPaths",
      "fileHash",
      "ATTRIBUTION_WORKSPACE_LEDGER",
    ]) {
      expect(
        attributionResultV1.safeParse({
          ...dailyResultFixture,
          manifest: {
            ...dailyResultFixture.manifest,
            [key]: "synthetic-private-canary",
          },
        }).success
      ).toBe(false);
    }
  });

  it.each(['{"a":1,"\\u0061":2}', '"\\ud800"', "NaN", "01", "[1,]"])(
    "rejects noncanonicalizable input %s",
    (json) => {
      expect(() => parseExactJson(new TextEncoder().encode(json))).toThrow(
        SyntaxError
      );
    }
  );

  it("uses exact decimal and UTF-8 key ordering", () => {
    const input = new TextEncoder().encode(
      '{"𐀀":1.00,"":-12.340e+10,"zero":-0}'
    );
    expect(canonicalJson(parseExactJson(input))).toBe(
      '{"zero":0,"":-1234e8,"𐀀":1e0}'
    );
  });
});

describe("separate strict attribution lane", () => {
  it("pins the logical digests across page count, gzip and reverse delivery", async () => {
    const first = await pageResultFixture(pricedResultFixture, 50, sha256);
    const paged = await pageResultFixture(pricedResultFixture, 3, sha256);
    const reversed = paged
      .map((page) =>
        decodeAttributionPage(gunzipSync(gzipSync(encodeFixture(page))))
      )
      .reverse();
    const result = await verifyCompleteStage(reversed, sha256);
    expect(await digestResult(result, sha256)).toEqual({
      rowDigest:
        "1901fdca03b581d77f32b7add48c1f97cd2743195042e74fe74b5377f1443c9b",
      resultDigest:
        "b880b6b0c08d7fb3ab97899bf13955a0acdb41ef4e16a77b7f03581a8f0cf26b",
    });
    expect(await digestResult(result, sha256)).toEqual({
      rowDigest: first[0]?.rowDigest,
      resultDigest: first[0]?.resultDigest,
    });
    expect(paged[0]?.pageLayoutId).not.toBe(first[0]?.pageLayoutId);
  });

  it("hashes a release-only update independently from the logical rows", async () => {
    const before = decodeLosslessResult(encodeFixture(pricedResultFixture));
    const after = decodeLosslessResult(
      encodeFixture({
        ...pricedResultFixture,
        manifest: {
          ...pricedResultFixture.manifest,
          stamp: { modelVersion: 2, switchSet: "release-2" },
        },
      })
    );
    const a = await digestResult(before, sha256);
    const b = await digestResult(after, sha256);
    expect(a.rowDigest).toBe(b.rowDigest);
    expect(a.resultDigest).not.toBe(b.resultDigest);
  });

  it("holds the incumbent after reset and ignores delayed receipts from an earlier fence", async () => {
    const service = newService();
    const pages = await pageResultFixture(pricedResultFixture, 2, sha256);
    const page0 = pages[0];
    if (!page0) {
      throw new Error("Expected a staged fixture");
    }
    expect(attributionPageV1.parse(page0)).toEqual(page0);
    const pending = await service.send(encodeFixture(page0), 0);
    expect(attributionReplyV1.parse(pending).outcome).toBe(
      Outcome.ContinuePaging
    );
    let receipt = pending;
    for (const page of pages.slice(1)) {
      receipt = await service.send(encodeFixture(page), 1);
    }
    expect(receipt.outcome).toBe(Outcome.Accepted);
    service.reset("fixture-reset");
    service.reset("fixture-reset");
    expect(service.generation).toBe(1);
    expect(service.visibleOffer()?.resultDigest).toBe(page0.resultDigest);
    expect(await service.send(encodeFixture(page0), 2)).toMatchObject({
      outcome: Outcome.Error,
      code: ErrorCode.StaleGeneration,
    });
    expect(
      keptPageCanDecode({
        acceptedAt: 0,
        now: 1,
        sessionRetentionEndsAt: Number.MAX_SAFE_INTEGER,
        sessionDeleted: false,
        decoded: false,
        accepted: page0,
        current: { ...page0, generation: 1 },
      })
    ).toBe(false);
    for (const page of pages) {
      await service.send(encodeFixture({ ...page, generation: 1 }), 3);
    }
    expect(service.visibleOffer()?.generation).toBe(1);
  });

  it("replays equivalent pages, retains equal-order conflicts and recognizes stamp-only changes", async () => {
    const service = newService();
    const [base] = await pageResultFixture(pricedResultFixture, 80, sha256);
    if (!base) {
      throw new Error("Expected result page");
    }
    expect((await service.send(encodeFixture(base), 0)).outcome).toBe(
      Outcome.Accepted
    );
    expect((await service.send(encodeFixture(base), 1)).outcome).toBe(
      Outcome.Replayed
    );
    const conflict = { ...base, resultDigest: "b".repeat(64) };
    expect(await service.send(encodeFixture(conflict), 2)).toMatchObject({
      code: ErrorCode.EqualOrderConflict,
    });
    expect(service.visibleOffer()?.resultDigest).toBe(base.resultDigest);
    expect(
      await service.send(
        encodeFixture({
          ...base,
          extentBytes: base.extentBytes + 1,
          manifest: {
            ...pricedResultFixture.manifest,
            extentBytes: base.extentBytes + 1,
          },
        }),
        2
      )
    ).toMatchObject({
      outcome: Outcome.Error,
      code: ErrorCode.DigestMismatch,
    });
    expect(service.visibleOffer()?.extentBytes).toBe(base.extentBytes);
    const manifest = {
      ...pricedResultFixture.manifest,
      stamp: { modelVersion: 2, switchSet: "fixture-release-two" },
    };
    const [stampOnly] = await pageResultFixture(
      { ...pricedResultFixture, manifest },
      1,
      sha256
    );
    expect((await service.send(encodeFixture(stampOnly), 3)).outcome).toBe(
      Outcome.StampOnly
    );
    expect(await service.send(encodeFixture(base), 4)).toMatchObject({
      outcome: Outcome.Superseded,
      acceptedExtentBytes: base.extentBytes,
      acceptedInputRevision: base.inputRevision,
    });
  });

  it("returns a separate daily-only pending outcome and rejects a legacy or impossible page", async () => {
    const service = newService();
    const [page] = await pageResultFixture(dailyResultFixture, 100, sha256);
    expect(await service.send(encodeFixture(page), 0)).toMatchObject({
      outcome: Outcome.Pending,
      reason: EligibilityReason.IncompleteInput,
      missingPageRanges: [],
    });
    expect(
      await service.send(encodeFixture({ sessions: [], tokenEvents: [] }), 1)
    ).toMatchObject({ code: ErrorCode.InvalidPage });
    expect(
      await service.send(encodeFixture({ ...page, pageIndex: 1 }), 1)
    ).toMatchObject({ code: ErrorCode.InvalidPage });
    expect(
      await service.send(
        encodeFixture({
          ...page,
          protocolVersion: ATTRIBUTION_PROTOCOL_VERSION + 1,
        }),
        1
      )
    ).toMatchObject({ code: ErrorCode.UnsupportedProtocol });
    expect(service.visibleOffer()).toBeUndefined();
  });

  it("rejects an adjacent ordinal gap before staging the corrected page", async () => {
    const service = newService();
    const [first, adjacent] = await pageResultFixture(
      pricedResultFixture,
      1,
      sha256
    );
    expect(await service.send(encodeFixture(first), 0)).toMatchObject({
      outcome: Outcome.ContinuePaging,
    });
    expect(
      await service.send(
        encodeFixture({
          ...adjacent,
          firstRowOrdinal: adjacent.firstRowOrdinal + 1,
        }),
        1
      )
    ).toMatchObject({ outcome: Outcome.Error, code: ErrorCode.InvalidPage });
    expect(await service.send(encodeFixture(adjacent), 2)).toMatchObject({
      outcome: Outcome.Pending,
    });
  });

  it("rejects a page that leaves no ordinals for its advertised successors", async () => {
    const service = newService();
    const [, page] = await pageResultFixture(pricedResultFixture, 1, sha256);
    const impossible = {
      ...page,
      firstRowOrdinal: Number.MAX_SAFE_INTEGER - page.rows.length,
    };
    expect(attributionPageV1.safeParse(impossible).success).toBe(false);
    expect(await service.send(encodeFixture(impossible), 0)).toMatchObject({
      outcome: Outcome.Error,
      code: ErrorCode.InvalidPage,
    });
    expect(await service.send(encodeFixture(page), 1)).toMatchObject({
      outcome: Outcome.Pending,
    });
  });

  it.each([false, true])(
    "keeps the newer engine offer when an older verification finishes last (stamp only: %s)",
    async (stampOnly) => {
      const entered = testSignal();
      const resume = testSignal();
      let pause = false;
      const service = newService(async (bytes) => {
        if (pause) {
          pause = false;
          entered.resolve();
          await resume.promise;
        }
        return sha256(bytes);
      });
      async function offer(version: number) {
        const [page] = await pageResultFixture(
          {
            ...pricedResultFixture,
            manifest: {
              ...pricedResultFixture.manifest,
              stamp: {
                ...pricedResultFixture.manifest.stamp,
                modelVersion: version,
              },
            },
          },
          80,
          sha256
        );
        return encodeFixture(page);
      }
      if (stampOnly) {
        await service.send(await offer(1), 1);
      }
      pause = true;
      const older = service.send(await offer(2), 2);
      await entered.promise;
      try {
        expect((await service.send(await offer(3), 3)).outcome).toBe(
          stampOnly ? Outcome.StampOnly : Outcome.Accepted
        );
      } finally {
        resume.resolve();
      }
      expect((await older).outcome).toBe(Outcome.Superseded);
      expect(service.visibleOffer()?.stamp.modelVersion).toBe(3);
    }
  );

  it("stages interleaved layouts separately and expires duplicate-only progress at the exact boundary", async () => {
    const service = newService();
    const pages = await pageResultFixture(pricedResultFixture, 2, sha256);
    const alternate = await pageResultFixture(pricedResultFixture, 3, sha256);
    const [first, next] = pages;
    const [changed] = alternate;
    if (!(first && next && changed)) {
      throw new Error("Expected multiple pages");
    }
    expect(stageKey("fixture-org", first)).not.toBe(
      stageKey("fixture-org", changed)
    );
    expect(stageKey("fixture-org", first)).not.toBe(
      stageKey("fixture-org", { ...first, senderId: "different-sender" })
    );
    await service.send(encodeFixture(first), 0);
    await service.send(
      encodeFixture(first),
      ATTRIBUTION_STAGE_INACTIVITY_MS - 1
    );
    expect(
      await service.send(encodeFixture(next), ATTRIBUTION_STAGE_INACTIVITY_MS)
    ).toMatchObject({
      outcome: Outcome.Pending,
      missingPageRanges: [
        [0, 1],
        [2, pages.length],
      ],
    });
  });

  it("uses model release, extent, then revision as precedence and fences authorized rereads at day 90", async () => {
    const pages = await pageResultFixture(pricedResultFixture, 50, sha256);
    const baseline = offerIdentity.strip().parse(pages[0]);
    expect(
      compareOffers(
        {
          ...baseline,
          extentBytes: baseline.extentBytes + 1,
          inputRevision: 0,
        },
        baseline
      )
    ).toBe(1);
    expect(
      compareOffers(
        {
          ...baseline,
          inputRevision: baseline.inputRevision + 1,
          stamp: { ...baseline.stamp, modelVersion: 0 },
        },
        baseline
      )
    ).toBe(-1);
    expect(
      compareOffers(
        {
          ...baseline,
          extentBytes: baseline.extentBytes - 1,
          stamp: { ...baseline.stamp, modelVersion: 2 },
        },
        baseline
      )
    ).toBe(1);
    const kept = {
      acceptedAt: 0,
      sessionRetentionEndsAt: Number.MAX_SAFE_INTEGER,
      sessionDeleted: false,
      decoded: false,
      accepted: baseline,
      current: baseline,
    };
    expect(
      keptPageCanDecode({ ...kept, now: ATTRIBUTION_UNREAD_RETENTION_MS - 1 })
    ).toBe(true);
    expect(
      keptPageCanDecode({ ...kept, now: ATTRIBUTION_UNREAD_RETENTION_MS })
    ).toBe(false);
    expect(keptPageCanDecode({ ...kept, now: 1, sessionDeleted: true })).toBe(
      false
    );
    expect(keptPageCanDecode({ ...kept, now: 1, decoded: true })).toBe(false);
  });
});

describe("fixture-only consumers", () => {
  const eligible = {
    currentTargetId: "current",
    preparedTargetId: "current",
    ordinarilyEligible: true,
    capabilities: { agentSessionSyncAttributionV1: true },
  };
  it.each([DataSyncLevel.Metadata, DataSyncLevel.Redacted, DataSyncLevel.Full])(
    "uses the same result at %s consent",
    (consent) => {
      expect(canOfferAttribution({ ...eligible, consent })).toBe(true);
      expect(
        canOfferAttribution({
          ...eligible,
          consent,
          currentTargetId: "another",
        })
      ).toBe(false);
      expect(
        canOfferAttribution({ ...eligible, consent, ordinarilyEligible: false })
      ).toBe(false);
      for (const capability of [
        undefined,
        {},
        { agentSessionSyncAttributionV1: false },
        { agentSessionSyncAttributionV1: "true" },
      ]) {
        expect(
          canOfferAttribution({
            ...eligible,
            consent,
            capabilities: capability,
          })
        ).toBe(false);
      }
    }
  );

  it("doesn't offer with off or unanswered consent", () => {
    expect(canOfferAttribution(eligible)).toBe(false);
    expect(
      canOfferAttribution({ ...eligible, consent: DataSyncLevel.Off })
    ).toBe(false);
  });

  it.each([ReadFamily.Session, ReadFamily.BranchLocal])(
    "reads measured and cached Local %s",
    (family) => {
      const offline = attributionShareResponseV1.parse(
        localReadFixture(family, false)
      );
      const cached = attributionShareResponseV1.parse(
        localReadFixture(family, true)
      );
      expect(offline.total).toMatchObject({ units: 1, amount: null });
      expect(cached.total).toMatchObject({
        units: 1,
        amount: { bookedMicros: 10_000 },
      });
      const [snapshot] = cached.snapshots;
      if (!snapshot) {
        throw new Error("Expected a cached snapshot");
      }
      expect(mayUseCachedApiPrice(snapshot, snapshot, true)).toBe(true);
      expect(mayUseCachedApiPrice(snapshot, snapshot, false)).toBe(false);
      expect(
        mayUseCachedApiPrice(
          snapshot,
          { ...snapshot, priceRevision: null },
          true
        )
      ).toBe(false);
      expect(
        mayUseCachedApiPrice(
          snapshot,
          { ...snapshot, scopeKey: "another" },
          true
        )
      ).toBe(false);
    }
  );
});

function newService(hash = sha256) {
  return new AttributionFixtureService({
    sha256: hash,
    sessionId: fixtureId.Session,
    senderId: fixtureId.Sender,
    organizationId: "fixture-org",
  });
}

function testSignal() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((notify) => {
    resolve = notify;
  });
  return { promise, resolve };
}
