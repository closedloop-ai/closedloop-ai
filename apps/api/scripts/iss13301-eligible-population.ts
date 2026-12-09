import { ArtifactType } from "@repo/api/src/types/artifact";
import { ProvenanceRelationshipKind } from "@repo/api/src/types/provenance-relationship";
import { withDb } from "@repo/database";
import { linkTypesForKinds } from "@/app/agent-sessions/service/provenance-eligibility";
import {
  accumulateFleet,
  emptyTally,
  type PagedRead,
  readPages,
  reportTally,
  type Tally,
  type TallyReport,
  tallyRow,
} from "./iss13301-eligible-population-tally";

const DEFAULT_PAGE = 500;
const DEFAULT_MAX = 200_000;

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

function positiveInteger(name: string, fallback: number): number {
  const raw = flag(name);
  if (raw === undefined) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

async function measure(options: {
  organizationId: string | undefined;
  page: number;
  max: number;
}): Promise<{ byOrganization: Map<string, Tally> } & PagedRead> {
  const byOrganization = new Map<string, Tally>();
  const linkTypes = linkTypesForKinds([
    ProvenanceRelationshipKind.Contribution,
    ProvenanceRelationshipKind.Comment,
  ]);
  const organizationScope = options.organizationId
    ? { organizationId: options.organizationId }
    : {};
  const paged = await readPages(
    (after, take) =>
      withDb((db) =>
        db.artifactLink.findMany({
          cursor: after === null ? undefined : { id: after },
          orderBy: { id: "asc" },
          select: {
            branchParticipation: true,
            id: true,
            metadata: true,
            organizationId: true,
            source: { select: { organizationId: true } },
            sourceId: true,
            target: {
              select: {
                branch: {
                  select: { branchName: true, repositoryFullName: true },
                },
                organizationId: true,
              },
            },
          },
          skip: after === null ? 0 : 1,
          take,
          where: {
            linkType: { in: linkTypes },
            source: {
              is: { type: ArtifactType.Session, ...organizationScope },
            },
            target: { is: { type: ArtifactType.Branch, ...organizationScope } },
            ...organizationScope,
          },
        })
      ),
    (row) =>
      tallyRow(tallyFor(byOrganization, row.organizationId), {
        branchName: row.target.branch?.branchName ?? null,
        branchParticipation: row.branchParticipation,
        metadata: row.metadata,
        organizationId: row.organizationId,
        repositoryFullName: row.target.branch?.repositoryFullName ?? null,
        sourceId: row.sourceId,
        sourceOrganizationId: row.source.organizationId,
        targetOrganizationId: row.target.organizationId,
      }),
    { max: options.max, page: options.page }
  );
  return { byOrganization, ...paged };
}

async function main(): Promise<void> {
  const { byOrganization, lastId, seen, truncated } = await measure({
    max: positiveInteger("--max", DEFAULT_MAX),
    organizationId: flag("--org"),
    page: positiveInteger("--page", DEFAULT_PAGE),
  });
  const fleet = emptyTally();
  const reported = new Map<string, TallyReport>();
  for (const [organizationId, tally] of byOrganization) {
    accumulateFleet(fleet, tally);
    reported.set(organizationId, reportTally(tally));
  }
  process.stdout.write(
    `${JSON.stringify(
      {
        byOrganization: Object.fromEntries(reported),
        fleet: reportTally(fleet),
        lastId,
        linksRead: seen,
        note: "Link counts and session counts answer different questions: recoveredFromMetadata is the link share the 2,931 floor missed, sessionsOnlyViaMetadata is that share in SESSIONS (eligible with no column-stated link), and sessionsWrote is the AC-4 population in the session units AC-2 compares against. A truncated run is a partial population and its counts are not a fleet number.",
        truncated,
      },
      null,
      2
    )}\n`
  );
}

function tallyFor(
  byOrganization: Map<string, Tally>,
  organizationId: string
): Tally {
  const existing = byOrganization.get(organizationId);
  if (existing) {
    return existing;
  }
  const created = emptyTally();
  byOrganization.set(organizationId, created);
  return created;
}

main().catch((error) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
