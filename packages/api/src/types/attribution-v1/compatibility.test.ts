import { describe, expect, it } from "vitest";
import { attributionV1 } from "../agent-session-attribution-v1.ts";
import { DataSyncLevel } from "../data-sync-level.ts";
import { fixtureBounds } from "./fixtures.ts";
import {
  attributionDiagnosticsReadV1,
  confirmedLaunchReadV1,
} from "./links-diagnostics.ts";
import {
  attributionV1Manifest,
  generateAttributionV1JsonSchemas,
} from "./manifest.ts";
import {
  attributionShareReadV1,
  attributionShareResponseV1,
  hasCompleteBreakdown,
  ReadFamily,
} from "./read.ts";
import {
  diagnosticsFixtures,
  launchFixtures,
  readCompatibilityFixtures,
} from "./read-fixtures.ts";
import {
  canRecoverArchive,
  historyAdmissionRequestV1,
  historyAdmissionV1,
  historyBudgetV1,
  historyDownloadV1,
  historyInventoryV1,
  historyLeaseRequestV1,
  historyLeaseV1,
} from "./recovery.ts";
import { historyFixtures } from "./recovery-fixtures.ts";

describe("price and scope compatibility", () => {
  it.each(Object.entries(readCompatibilityFixtures))(
    "decodes %s read fixtures",
    (_name, fixture) => {
      const response = attributionShareResponseV1.parse(fixture);
      expect(response.total).toEqual(fixture.total);
    }
  );

  it("reconciles each available view from the same booked share", () => {
    const read = attributionShareResponseV1.parse(
      readCompatibilityFixtures.joint
    );
    expect(read.total.units).toBe(2);
    expect(read.total.amount?.bookedMicros).toBe(20_000);
    for (const view of [
      read.breakdown?.priceClasses,
      read.breakdown?.usageKinds,
    ]) {
      expect(view?.reduce((sum, item) => sum + item.value.units, 0)).toBe(
        read.total.units
      );
      expect(
        view?.reduce(
          (sum, item) => sum + (item.value.amount?.bookedMicros ?? 0),
          0
        )
      ).toBe(read.total.amount?.bookedMicros);
    }
  });

  it("omits both breakdown views for a missing contributor and retains measured zero", () => {
    const detailed = attributionShareResponseV1.parse(
      readCompatibilityFixtures.presentZero
    );
    const totalsOnly = attributionShareResponseV1.parse(
      readCompatibilityFixtures.missingDetail
    );
    expect(detailed.breakdown?.usageKinds[0]?.value.units).toBe(0);
    expect(
      detailed.breakdown?.priceClasses[0]?.value.amount?.bookedMicros
    ).toBe(0);
    expect(totalsOnly.breakdown).toBeUndefined();
    expect(hasCompleteBreakdown(detailed.shares)).toBe(true);
    expect(
      hasCompleteBreakdown([...detailed.shares, ...totalsOnly.shares])
    ).toBe(false);
  });

  it.each(Object.values(ReadFamily))(
    "retains the scope and bounds across %s pagination",
    (recipientFamily) => {
      const first = {
        recipientFamily,
        ...fixtureBounds,
        ids: ["fixture-id"],
        pageSize: 1,
      };
      const next = { ...first, cursor: "fixture-opaque-cursor" };
      expect(attributionShareReadV1.parse(first)).toEqual(first);
      expect(attributionShareReadV1.parse(next)).toEqual(next);
      expect(
        attributionShareReadV1.safeParse({
          ...first,
          filter: { projectId: "fixture-project" },
        }).success
      ).toBe(false);
      const { ids, ...base } = first;
      expect(
        attributionShareReadV1.parse({ ...base, filter: { recipientIds: ids } })
      ).toMatchObject(base);
    }
  );

  it("keeps foreign and missing launch parents indistinguishable", () => {
    const missing = confirmedLaunchReadV1.parse(launchFixtures.missingParent);
    const foreign = confirmedLaunchReadV1.parse(launchFixtures.foreignParent);
    expect(missing).toEqual(foreign);
    expect(confirmedLaunchReadV1.parse(launchFixtures.confirmed)).toMatchObject(
      launchFixtures.confirmed
    );
    expect(
      confirmedLaunchReadV1.safeParse({
        receiptId: "receipt",
        evidenceOrdinal: 2,
      }).success
    ).toBe(false);
  });

  it("keeps session rows out of aggregate diagnostics", () => {
    expect(attributionDiagnosticsReadV1.parse(diagnosticsFixtures.own)).toEqual(
      diagnosticsFixtures.own
    );
    expect(
      attributionDiagnosticsReadV1.parse(diagnosticsFixtures.aggregate)
    ).toEqual(diagnosticsFixtures.aggregate);
    expect(
      attributionDiagnosticsReadV1.safeParse({
        ...diagnosticsFixtures.aggregate,
        sessions: diagnosticsFixtures.own.sessions,
      }).success
    ).toBe(false);
    expect(
      attributionDiagnosticsReadV1.safeParse({
        ...diagnosticsFixtures.own,
        sessions: [
          {
            ...diagnosticsFixtures.own.sessions[0],
            privateName: "synthetic-canary",
          },
        ],
      }).success
    ).toBe(false);
  });
});

describe("archive and pacing compatibility", () => {
  it("keeps inventory pages, the compressed parent and archive-only child distinct", () => {
    const { inventory, pagedArchive, unreported, partial, compatibleParts } =
      historyFixtures;
    expect(historyInventoryV1.parse(inventory)).toEqual(inventory);
    expect(historyInventoryV1.parse(pagedArchive)).toEqual(pagedArchive);
    expect(pagedArchive.cursor).toBe(inventory.nextCursor);
    expect(compatibleParts[1]?.parentPartId).toBe(compatibleParts[0]?.partId);
    expect(historyInventoryV1.parse(unreported)).toEqual(unreported);
    expect(historyInventoryV1.parse(partial)).toEqual(partial);
  });

  it("round-trips fenced lease and file grants; a history stop is a distinct successful response", () => {
    const fixtures = historyFixtures;
    for (const request of [fixtures.acquire, fixtures.renew]) {
      expect(historyLeaseRequestV1.parse(request)).toEqual(request);
    }
    for (const reply of [
      fixtures.lease,
      fixtures.successor,
      fixtures.expired,
      fixtures.replaced,
      fixtures.stale,
    ]) {
      expect(historyLeaseV1.parse(reply)).toEqual(reply);
    }
    expect(fixtures.successor.fence).toBeGreaterThan(fixtures.lease.fence);
    expect(historyAdmissionRequestV1.parse(fixtures.admit)).toEqual(
      fixtures.admit
    );
    for (const reply of [
      fixtures.grant,
      fixtures.pending,
      fixtures.stale,
      fixtures.stop,
    ]) {
      expect(historyAdmissionV1.parse(reply)).toEqual(reply);
    }
    for (const reply of [
      fixtures.download,
      fixtures.denied,
      fixtures.unavailable,
      fixtures.pending,
    ]) {
      expect(historyDownloadV1.parse(reply)).toEqual(reply);
    }
    expect(historyBudgetV1.parse(fixtures.budget).byteBudget).toBe(0);
  });

  it("requires current same-owner and same-organization consent on both ends", () => {
    const { authority } = historyFixtures;
    const request = {
      source: authority,
      destination: authority,
      contents: DataSyncLevel.Full,
      available: true,
    };
    expect(canRecoverArchive(request)).toBe(true);
    expect(canRecoverArchive({ ...request, available: false })).toBe(false);
    expect(
      canRecoverArchive({
        ...request,
        destination: { ...authority, ownerId: "other-owner" },
      })
    ).toBe(false);
    expect(
      canRecoverArchive({
        ...request,
        destination: { ...authority, organizationId: "other-org" },
      })
    ).toBe(false);
    for (const consent of [
      DataSyncLevel.Metadata,
      DataSyncLevel.Redacted,
      DataSyncLevel.Off,
      undefined,
    ]) {
      expect(
        canRecoverArchive({ ...request, source: { ...authority, consent } })
      ).toBe(false);
      expect(
        canRecoverArchive({
          ...request,
          destination: { ...authority, consent },
        })
      ).toBe(false);
    }
  });
});

it("publishes one generated schema per manifest entry and keeps the producer boundary closed", () => {
  const schemas = generateAttributionV1JsonSchemas();
  expect(attributionV1.generateJsonSchemas()).toEqual(schemas);
  expect(Object.keys(schemas).sort()).toEqual(
    attributionV1Manifest.families.flatMap((family) => family.schemas).sort()
  );
  expect(schemas.attributionResultV1).toMatchObject({
    additionalProperties: false,
  });
  expect(JSON.stringify(schemas)).not.toContain("ATTRIBUTION_WORKSPACE_LEDGER");
  expect(JSON.stringify(schemas)).not.toContain("verifiedBranchWrites");
});
