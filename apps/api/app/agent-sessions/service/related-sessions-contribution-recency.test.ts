import { LinkType } from "@repo/api/src/types/artifact";
import {
  ProvenanceRelationshipKind,
  RELATED_SESSION_ELIGIBLE_KINDS,
} from "@repo/api/src/types/provenance-relationship";
import { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  readSessionProvenanceEvidence,
  selectLatestEligibleContributions,
} from "./provenance-eligibility";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
}));

const ORG = "org-1";
const ARTIFACT = "artifact-doc-1";
const SESSION_REVISED = "session-revised";
const SESSION_LEGACY = "session-legacy";

const FIRST_LINKED = new Date("2026-08-22T09:00:00.000Z");
const REVISED = new Date("2026-08-22T17:00:00.000Z");

type LinkRow = {
  sourceId: string;
  linkType: string;
  branchParticipation: string | null;
  metadata: unknown;
  lastContributedAt: Date | null;
  createdAt: Date;
};

const LINK_ROW_COLUMNS: Record<string, (row: LinkRow) => unknown> = {
  sourceId: (row) => row.sourceId,
  linkType: (row) => row.linkType,
  branchParticipation: (row) => row.branchParticipation,
  metadata: (row) => row.metadata,
  lastContributedAt: (row) => row.lastContributedAt,
  createdAt: (row) => row.createdAt,
};

function contributionLink(overrides: Partial<LinkRow>): LinkRow {
  return {
    sourceId: SESSION_REVISED,
    linkType: LinkType.RelatesTo,
    branchParticipation: null,
    metadata: { relation: ArtifactRefRelation.Created },
    lastContributedAt: null,
    createdAt: FIRST_LINKED,
    ...overrides,
  };
}

let linkRows: LinkRow[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  linkRows = [];
  const db = {
    artifactLink: {
      findMany: ({ select }: { select?: Record<string, boolean> }) =>
        Promise.resolve(
          linkRows.map((row) => {
            const projected: Record<string, unknown> = {};
            for (const [column, read] of Object.entries(LINK_ROW_COLUMNS)) {
              if (select?.[column] === true) {
                projected[column] = read(row);
              }
            }
            return projected;
          })
        ),
    },
    agentComponentSessionUsage: { findMany: () => Promise.resolve([]) },
  };
  mocks.withDb.mockImplementation((cb: (client: typeof db) => unknown) =>
    cb(db)
  );
});

async function evidenceFor(): Promise<
  { sessionArtifactId: string; occurredAt: Date }[]
> {
  const rows = await readSessionProvenanceEvidence({
    organizationId: ORG,
    artifactId: ARTIFACT,
    kinds: RELATED_SESSION_ELIGIBLE_KINDS,
  });
  return rows.map((row) => ({
    sessionArtifactId: row.sessionArtifactId,
    occurredAt: row.occurredAt,
  }));
}

describe("Related Sessions contribution recency (ISS-7669)", () => {
  it("reports the last-contributed instant, not the first-linked one", async () => {
    linkRows = [
      contributionLink({ createdAt: FIRST_LINKED, lastContributedAt: REVISED }),
    ];

    const [row] = await evidenceFor();

    expect(row.occurredAt).toEqual(new Date("2026-08-22T17:00:00.000Z"));
    expect(row.occurredAt).not.toEqual(new Date("2026-08-22T09:00:00.000Z"));
  });

  it("falls back to the creation instant for a row written before the column existed", async () => {
    linkRows = [
      contributionLink({ createdAt: FIRST_LINKED, lastContributedAt: null }),
    ];

    const [row] = await evidenceFor();

    expect(row.occurredAt).toEqual(new Date("2026-08-22T09:00:00.000Z"));
  });

  it("still classifies the edge's kind while carrying the newer timestamp", async () => {
    linkRows = [
      contributionLink({ lastContributedAt: REVISED }),
      contributionLink({
        sourceId: SESSION_LEGACY,
        metadata: { relation: ArtifactRefRelation.Referenced },
        lastContributedAt: REVISED,
      }),
    ];

    const rows = await readSessionProvenanceEvidence({
      organizationId: ORG,
      artifactId: ARTIFACT,
      kinds: RELATED_SESSION_ELIGIBLE_KINDS,
    });

    expect(rows[0].kind).toBe(ProvenanceRelationshipKind.Contribution);
    expect(rows[1].kind).toBe(ProvenanceRelationshipKind.Reference);
  });

  it("orders a restated old edge above a never-restated newer one", async () => {
    const NEVER_RESTATED = new Date("2026-08-22T12:00:00.000Z");
    linkRows = [
      contributionLink({ createdAt: FIRST_LINKED, lastContributedAt: REVISED }),
      contributionLink({
        sourceId: SESSION_LEGACY,
        createdAt: NEVER_RESTATED,
        lastContributedAt: null,
      }),
    ];

    const ordered = selectLatestEligibleContributions(
      await readSessionProvenanceEvidence({
        organizationId: ORG,
        artifactId: ARTIFACT,
        kinds: RELATED_SESSION_ELIGIBLE_KINDS,
      }),
      RELATED_SESSION_ELIGIBLE_KINDS
    );

    expect(ordered.map((row) => row.sessionArtifactId)).toEqual([
      SESSION_REVISED,
      SESSION_LEGACY,
    ]);
  });
});
