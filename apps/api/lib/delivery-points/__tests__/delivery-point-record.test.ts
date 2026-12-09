import { NumeratorProvider } from "@repo/api/src/types/numerator-provider";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/database")>();
  const mocked = Object.assign(vi.fn(), { tx: vi.fn() });
  return { ...actual, withDb: mocked };
});

import {
  DeliveryContributorRole,
  DeliveryItemType,
  DeliveryMatchOutcome,
  withDb,
} from "@repo/database";
import type { DeliveryMatchTarget } from "../delivery-point-matcher";
import type { NormalizedDeliveryPoint } from "../delivery-point-record";
import { persistDeliveryPoints } from "../delivery-point-store";

const ORG = "org-1";

const DERIVED_PROVIDER_RE = /derived/;

const STORY_POINT_RECORD: NormalizedDeliveryPoint = {
  providerItemId: "JIRA-STORY-991",
  providerInteractionId: null,
  itemType: DeliveryItemType.TICKET,
  rawItemType: "Story",
  role: DeliveryContributorRole.ASSIGNEE,
  rawRole: "assignee",
  points: 8,
  deliveredOn: "2026-08-02",
  title: "ISS-4881: Add a widget export contract",
  providerPersonId: "acct-77",
  personEmail: "daveth.oakhurst@closedloop.ai",
};

const MATCHED_TARGET: DeliveryMatchTarget = {
  outcome: DeliveryMatchOutcome.MATCHED,
  repositoryFullName: "closedloop-ai/closedloop-ai",
  pullRequestNumber: 4228,
  pullRequestDetailId: "prd-4228",
  branchArtifactId: "art-branch-4228",
  artifacts: [],
};

type Upserted = {
  providerItemId: string;
  itemType: DeliveryItemType;
  role: DeliveryContributorRole;
  points: number;
  personEmail: string;
  title: string;
  providerInteractionId: string | null;
};

let upserts: Upserted[] = [];

function makeFakeDb() {
  return {
    deliveryPoint: {
      upsert: (args: {
        where: {
          organizationId_provider_providerItemId: { providerItemId: string };
        };
        create: Record<string, unknown>;
      }) => {
        upserts.push(args.create as unknown as Upserted);
        return Promise.resolve({
          id: `dp-${args.where.organizationId_provider_providerItemId.providerItemId}`,
        });
      },
    },
    deliveryPointArtifact: {
      deleteMany: () => Promise.resolve({ count: 0 }),
      createMany: ({ data }: { data: unknown[] }) =>
        Promise.resolve({ count: data.length }),
    },
  };
}

describe("the delivery-point store accepts a record no provider package produced", () => {
  beforeEach(() => {
    upserts = [];
    vi.clearAllMocks();
    const db = makeFakeDb();
    vi.mocked(withDb.tx).mockImplementation((callback) =>
      Promise.resolve(callback(db as never))
    );
  });

  it("persists a hand-built record with no provider row behind it", async () => {
    const result = await persistDeliveryPoints(ORG, NumeratorProvider.Pensero, [
      { point: STORY_POINT_RECORD, target: MATCHED_TARGET, userId: "user-1" },
    ]);

    expect(result.rowsWritten).toBe(1);
    expect(upserts).toEqual([
      expect.objectContaining({
        providerItemId: "JIRA-STORY-991",
        itemType: DeliveryItemType.TICKET,
        rawItemType: "Story",
        role: DeliveryContributorRole.ASSIGNEE,
        rawRole: "assignee",
        points: 8,
        personEmail: "daveth.oakhurst@closedloop.ai",
        providerInteractionId: null,
      }),
    ]);
  });

  it("stores a measured zero from that record as a measured zero", async () => {
    await persistDeliveryPoints(ORG, NumeratorProvider.Pensero, [
      {
        point: { ...STORY_POINT_RECORD, points: 0 },
        target: MATCHED_TARGET,
        userId: null,
      },
    ]);
    expect(upserts[0].points).toBe(0);
  });

  it("refuses a DERIVED provider rather than pretending to have stored it", async () => {
    await expect(
      persistDeliveryPoints(ORG, NumeratorProvider.Loc, [
        { point: STORY_POINT_RECORD, target: MATCHED_TARGET, userId: null },
      ])
    ).rejects.toThrow(DERIVED_PROVIDER_RE);
    expect(upserts).toEqual([]);
  });
});
