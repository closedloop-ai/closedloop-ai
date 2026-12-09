import type { DeliveryWindow } from "@repo/api/src/insights/delivery-kpis/normalized-rows";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  ArtifactRefMethod,
  allowsUniqueBranchPrFallback,
  classifySessionPrMetadata,
  commandDerivedSessionPrRefsFromMetadata,
  PROSE_MENTION_REF_METHODS,
  parseSessionPrLinkMetadata,
  SessionArtifactLinkKind,
  SessionPrMetadataClassificationKind,
  sessionPrIdentityKey,
} from "@repo/api/src/types/session-artifact-link";
import {
  declaresSessionBranchLinkKind,
  sessionPrIdentityMetadataSchema,
} from "@repo/api/src/types/session-pr-link-metadata";
import { Prisma, withDb } from "@repo/database";
import { DB_POOL_ACQUIRE_TIMEOUT_MS } from "@repo/database/pool-config";
import type { LimitFunction } from "p-limit";
import pLimit from "p-limit";
import { z } from "zod";
import { BRANCH_PRODUCT_READ_SNAPSHOT_BOUNDED_TIMEOUT_MS } from "@/app/branches/branch-product-read-snapshot";
import { readInIdChunks } from "./session-pr-links-chunking";
import type { SessionPopulation } from "./session-pr-links-sql";
import { sessionLinkedPopulationLinkSql } from "./session-pr-links-sql";

export const SessionPrLinkAudience = {
  Metric: "metric",

  Evidence: "evidence",
} as const;
export type SessionPrLinkAudience =
  (typeof SessionPrLinkAudience)[keyof typeof SessionPrLinkAudience];

export const MergedPrBranchAdmissionKind = {
  ExactIdentity: "exact_identity",
  LegacyUniqueBranch: "legacy_unique_branch",
  TierTwoUniqueBranch: "tier_two_unique_branch",
} as const;
export type MergedPrBranchAdmissionKind =
  (typeof MergedPrBranchAdmissionKind)[keyof typeof MergedPrBranchAdmissionKind];

export function sessionPrLinkKindWhere(
  audience: SessionPrLinkAudience
): Prisma.ArtifactLinkWhereInput {
  const strong: Prisma.ArtifactLinkWhereInput[] = [
    {
      metadata: {
        path: ["linkKind"],
        equals: SessionArtifactLinkKind.SessionPr,
      },
    },
    {
      metadata: {
        path: ["linkKinds"],
        array_contains: [SessionArtifactLinkKind.SessionPrSet],
      },
    },
  ];
  if (audience === SessionPrLinkAudience.Metric) {
    return { OR: strong };
  }
  return {
    OR: [
      ...strong,
      {
        metadata: {
          path: ["linkKind"],
          equals: SessionArtifactLinkKind.SessionPrProse,
        },
      },

      {
        metadata: {
          path: ["linkKinds"],
          array_contains: [SessionArtifactLinkKind.SessionPrProse],
        },
      },
    ],
  };
}

export function sessionPrLinkWhere(
  audience: SessionPrLinkAudience
): Prisma.ArtifactLinkWhereInput {
  return {
    linkType: LinkType.RelatesTo,
    ...sessionPrLinkKindWhere(audience),
  };
}

export function sessionBranchNonProseLinkArm(): Prisma.ArtifactLinkWhereInput {
  return {
    AND: [
      {
        OR: [
          {
            metadata: {
              path: ["linkKind"],
              equals: SessionArtifactLinkKind.SessionBranch,
            },
          },
          {
            metadata: {
              path: ["linkKinds"],
              array_contains: [SessionArtifactLinkKind.SessionBranch],
            },
          },
        ],
      },

      {
        OR: [
          { metadata: { path: ["method"], equals: Prisma.AnyNull } },
          {
            NOT: {
              OR: [
                {
                  metadata: {
                    path: ["method"],
                    equals: ArtifactRefMethod.PrMentionInProse,
                  },
                },
                {
                  metadata: {
                    path: ["method"],
                    equals: ArtifactRefMethod.BranchMentionInProse,
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

export function sessionLinkedPopulationArms(): Prisma.ArtifactLinkWhereInput[] {
  return [
    ...(sessionPrLinkKindWhere(SessionPrLinkAudience.Metric).OR ?? []),
    sessionBranchNonProseLinkArm(),
  ];
}

export function isNonProseSessionBranchLink(metadata: unknown): boolean {
  if (
    classifySessionPrMetadata(metadata).kind ===
    SessionPrMetadataClassificationKind.Invalid
  ) {
    return false;
  }
  const parsed = sessionPrIdentityMetadataSchema.safeParse(metadata);
  if (!parsed.success) {
    return false;
  }
  if (!declaresSessionBranchLinkKind(parsed.data)) {
    return false;
  }
  const method = (parsed.data as { method?: unknown }).method;
  return !(typeof method === "string" && PROSE_MENTION_REF_METHODS.has(method));
}

export type MergedPrDetail = {
  number: number | null;
  repositoryId?: string | null;
  prState: string | null;
  mergedAt: Date | null;
  lastVerifiedAt: Date | null;
  repositoryFullName: string | null;
  repository: { fullName: string } | null;
} | null;

export function isMergedPrDetail(detail: MergedPrDetail): boolean {
  return Boolean(
    detail?.lastVerifiedAt &&
      detail.prState === GitHubPRState.Merged &&
      detail.mergedAt !== null
  );
}

export function mergedPrIdentity(
  detail: MergedPrDetail,
  targetId: string
): string {
  const repo =
    detail?.repository?.fullName ?? detail?.repositoryFullName ?? null;
  return repo && detail?.number != null
    ? sessionPrIdentityKey(repo, detail.number)
    : `branch:${targetId}`;
}

export function sessionPrLinkFromSessions(
  where: Prisma.SessionDetailWhereInput
): Prisma.ArtifactLinkWhereInput {
  return {
    ...sessionPrLinkWhere(SessionPrLinkAudience.Metric),
    source: {
      type: ArtifactType.Session,
      session: { is: where },
    },
  };
}

export function sessionBranchPrPopulationLinkWhere(): Prisma.ArtifactLinkWhereInput {
  return {
    linkType: LinkType.RelatesTo,
    ...sessionBranchNonProseLinkArm(),
  };
}

export async function hasMatchingSessionPrLinks(
  organizationId: string,
  population: SessionPopulation
): Promise<boolean> {
  const [row] = await withDb((db) =>
    db.$queryRaw<{ found: boolean }[]>(Prisma.sql`
      SELECT EXISTS (
        SELECT 1 FROM artifact_links al
        WHERE al.organization_id = ${organizationId}::uuid
          AND ${sessionLinkedPopulationLinkSql(Prisma.sql`al`)}
          AND ${population.containsSql(Prisma.sql`al.source_id`)}
      ) AS found
    `)
  );
  return row?.found === true;
}

export type LinkedBranchArtifact = {
  branchArtifact: {
    id: string;
    _count: { pullRequestDetails: number };
  };
};

export type SessionPrBranchAdmission = {
  exactIdentities: Set<string>;
  legacyUniqueFallback: boolean;
  tierTwoUniqueBranchFallback: boolean;
  pullRequestCount: number;

  branchEvidence: boolean;
};

export type MergedPrLinkRead<Detail> = {
  details: Detail[];
  admissionByBranchId: Map<string, SessionPrBranchAdmission>;
};

/**
 * Every DISTINCT merged PR in `organizationId` linked to a member session of
 * `population`, read from the PR side (ISS-6028).
 *
 * This replaces a session-side drain. The delivery scope deliberately carries no
 * session-activity date window, so paging every PR-linked session in the org —
 * each hydrating a `sourceLinks → target → branch → currentPullRequestDetail`
 * relation tree — grew monotonically forever to feed a fixed-size card. Reading
 * the PR side instead semi-joins BACK through the same links and returns
 * O(merged PRs in scope) narrow rows instead of O(PR-linked sessions) hydrated
 * ones. The predicate is unchanged, just relocated: `mergedPrDetailSql`
 * mirrors `isMergedPrDetail`, while the Branch semi-join admits verified
 * current and historical rows only after the separate identity index matches
 * canonical metadata or a unique-only legacy fallback.
 *
 * Deliberately UNCAPPED (no `take`): `mergedPrCount` and `medianPrSize` are
 * whole-population aggregates over the scope, so a page cap would silently
 * understate both rather than bound anything the caller could report as partial.
 * The population is the card's own answer — one row per merged PR, five scalars
 * wide — not an unbounded scan of a growing session history.
 *
 * ISS-9924: `mergedWithin` bounds the read on `mergedAt` — a range, not a cap.
 * Every consumer counts only PRs merged inside a window it evaluates (the SSOT
 * `mergedPrs` population, inclusive bounds), so an all-time read fetched every
 * other merged PR, parsed every link on its branch, and then discarded it. That
 * all-time population is what made the Sessions usage read the slowest route in
 * the API. Pass the SPAN of every window the caller evaluates; `null` reads
 * every merged PR.
 *
 * ISS-7694: the three statements (merged-PR ids, the hydrate, the branch link
 * read) run in ONE read-only `RepeatableRead` transaction, so they read one
 * snapshot. On separate snapshots a commit between them tears the answer:
 * `relinkPullRequestBranchInTransaction` moves a PR and its session→PR link to
 * another Branch in one commit, and landing between the hydrate and the link
 * read it leaves the PR on its old Branch with none of its links, so a merged,
 * linked PR drops out of the count, the median and LOC/$ although every
 * committed state counts it. The hydrate also trusts the id read's merged
 * predicate rather than re-applying it, which only holds on one snapshot. The
 * cost is one pooled connection held for the read; its statements and chunks
 * run one at a time on it.
 *
 * The budget is the Branch product snapshot's
 * (`BRANCH_PRODUCT_READ_SNAPSHOT_BOUNDED_TIMEOUT_MS`), measured on a
 * `RepeatableRead` read of the same PR and link tables under the ISS-10295 write
 * load, and far above this read's own production times. Datadog DBM on the
 * prod database, 2026-11-07T04:00Z to 2026-11-21T05:00Z: the id read ran 811
 * times at a 32 ms mean and the link read 1,288 times at 62 ms; the longest any
 * activity sample caught one in flight was 2,233 ms and 93 ms. The hydrate's
 * statement is not identifiable in DBM, so it is unmeasured, as are the
 * `continueOnSnapshot` reads that share the budget. Acquisition keeps the pool's
 * own `DB_POOL_ACQUIRE_TIMEOUT_MS`, the wait each statement had before.
 *
 * Neither this reader nor {@link hasMatchingSessionPrLinks} orders or pages its
 * rows, so ISS-7694's question of an index behind the link `orderBy` is moot:
 * there is no `orderBy` to back.
 *
 * @param limiter The caller's request-wide fan-out budget, when it has one. Call
 *   bounds compose by ADDITION, so a caller that also fans out elsewhere in the
 *   same stage hands its limiter down, and the whole transaction runs as ONE
 *   call of it rather than minting a second `DB_FANOUT_MAX_CONCURRENCY`.
 * @param continueOnSnapshot A further read that must agree with this one, run
 *   on the same snapshot after the link read; its result comes back as
 *   `continued`. It gets the transaction's one-at-a-time limiter, which its own
 *   chunked reads must use. The LOC/$ coverage probe is the caller: it looks up
 *   links by the branch ids this read returned, so on a later snapshot the same
 *   relink leaves it no links to find (ISS-7694).
 */
export function findMergedPrsLinkedToSessions<
  Select extends Prisma.PullRequestDetailSelect,
  Continued = undefined,
>(
  organizationId: string,
  population: SessionPopulation,
  select: Select,
  mergedWithin: DeliveryWindow | null = null,
  limiter?: LimitFunction,
  continueOnSnapshot?: (
    read: MergedPrLinkRead<
      Prisma.PullRequestDetailGetPayload<{ select: Select }> &
        LinkedBranchArtifact
    >,
    oneAtATime: LimitFunction
  ) => Promise<Continued>
): Promise<
  MergedPrLinkRead<
    Prisma.PullRequestDetailGetPayload<{ select: Select }> &
      LinkedBranchArtifact
  > & { continued?: Continued }
> {
  const readSnapshot = () =>
    withDb.tx(
      async (db) => {
        await db.$executeRaw`SET TRANSACTION READ ONLY`;

        const oneAtATime = pLimit(1);

        const prIds = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT p.id
        FROM pull_request_detail p
        WHERE p.organization_id = ${organizationId}::uuid
          AND ${mergedPrDetailSql(mergedWithin)}
          AND EXISTS (
            SELECT 1 FROM artifact_links al
            WHERE al.target_id = p.branch_artifact_id
              AND al.organization_id = ${organizationId}::uuid
              AND ${sessionLinkedPopulationLinkSql(Prisma.sql`al`)}
              AND ${population.containsSql(Prisma.sql`al.source_id`)}
          )
      `);
        const details = (await readInIdChunks(
          prIds.map((row) => row.id),
          (chunk) =>
            db.pullRequestDetail.findMany({
              where: { organizationId, id: { in: chunk } },
              select: {
                ...select,
                branchArtifact: {
                  select: {
                    id: true,
                    _count: { select: { pullRequestDetails: true } },
                  },
                },
              },
            }),
          oneAtATime
        )) as (Prisma.PullRequestDetailGetPayload<{ select: Select }> &
          LinkedBranchArtifact)[];
        const branchIds = [
          ...new Set(details.map((detail) => detail.branchArtifact.id)),
        ];
        const links = await readInIdChunks(
          branchIds,
          (chunk) =>
            db.$queryRaw<
              {
                targetId: string;
                metadata: Prisma.JsonValue;
                branchParticipation: string | null;
              }[]
            >(Prisma.sql`
          SELECT
            al.target_id AS "targetId",
            al.metadata,
            al.branch_participation AS "branchParticipation"
          FROM artifact_links al
          WHERE al.target_id = ANY(${chunk}::uuid[])
            AND al.organization_id = ${organizationId}::uuid
            AND ${sessionLinkedPopulationLinkSql(Prisma.sql`al`)}
            AND ${population.containsSql(Prisma.sql`al.source_id`)}
        `),
          oneAtATime
        );
        const pullRequestCountByBranchId = new Map(
          details.map((detail) => [
            detail.branchArtifact.id,
            detail.branchArtifact._count.pullRequestDetails,
          ])
        );
        const read = {
          details,
          admissionByBranchId: buildSessionPrAdmissionIndex(
            links,
            pullRequestCountByBranchId
          ),
        } as MergedPrLinkRead<
          Prisma.PullRequestDetailGetPayload<{ select: Select }> &
            LinkedBranchArtifact
        >;
        return continueOnSnapshot
          ? { ...read, continued: await continueOnSnapshot(read, oneAtATime) }
          : read;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        maxWait: DB_POOL_ACQUIRE_TIMEOUT_MS,
        timeout: BRANCH_PRODUCT_READ_SNAPSHOT_BOUNDED_TIMEOUT_MS,
      }
    );
  return limiter ? limiter(readSnapshot) : readSnapshot();
}

export type MergedPrBranchAdmission = {
  branchArtifactId: string;
  admissionKind: MergedPrBranchAdmissionKind;

  prIdentity: string | null;
};

export type SessionLinkedPrDetail = {
  number: number | null;
  repositoryId?: string | null;
  repositoryFullName: string | null;
  repository: { fullName: string } | null;
} & LinkedBranchArtifact;

export function sessionLinkedBranches(
  detail: SessionLinkedPrDetail,
  admissionByBranchId: ReadonlyMap<string, SessionPrBranchAdmission>
): MergedPrBranchAdmission[] {
  const repositoryFullName =
    detail.repository?.fullName ?? detail.repositoryFullName ?? null;
  const identity =
    repositoryFullName && detail.number != null
      ? sessionPrIdentityKey(repositoryFullName, detail.number)
      : null;
  const admission = admissionByBranchId.get(detail.branchArtifact.id);
  if (!admission) {
    return [];
  }
  if (identity && admission.exactIdentities.has(identity)) {
    return [
      {
        branchArtifactId: detail.branchArtifact.id,
        admissionKind: MergedPrBranchAdmissionKind.ExactIdentity,
        prIdentity: identity,
      },
    ];
  }
  if (admission.legacyUniqueFallback && admission.pullRequestCount === 1) {
    return [
      {
        branchArtifactId: detail.branchArtifact.id,
        admissionKind: MergedPrBranchAdmissionKind.LegacyUniqueBranch,
        prIdentity: null,
      },
    ];
  }
  if (
    canAdmitTierTwoUniqueBranch(detail, admission) &&
    admission.tierTwoUniqueBranchFallback
  ) {
    return [
      {
        branchArtifactId: detail.branchArtifact.id,
        admissionKind: MergedPrBranchAdmissionKind.TierTwoUniqueBranch,
        prIdentity: null,
      },
    ];
  }

  if (
    canAdmitTierTwoUniqueBranch(detail, admission) &&
    admission.branchEvidence &&
    admission.exactIdentities.size === 0
  ) {
    return [
      {
        branchArtifactId: detail.branchArtifact.id,
        admissionKind: MergedPrBranchAdmissionKind.TierTwoUniqueBranch,
        prIdentity: null,
      },
    ];
  }
  return [];
}

export function mergedPrLinkedBranches(
  detail: NonNullable<MergedPrDetail> & LinkedBranchArtifact,
  admissionByBranchId: ReadonlyMap<string, SessionPrBranchAdmission>
): MergedPrBranchAdmission[] {
  return sessionLinkedBranches(detail, admissionByBranchId);
}

export function buildSessionPrAdmissionIndex(
  links: readonly {
    targetId: string;
    metadata: unknown;
    branchParticipation?: string | null;
  }[],
  pullRequestCountByBranchId: ReadonlyMap<string, number>
): Map<string, SessionPrBranchAdmission> {
  const byBranchId = new Map<string, SessionPrBranchAdmission>();
  for (const link of links) {
    const admission = byBranchId.get(link.targetId) ?? {
      exactIdentities: new Set<string>(),
      legacyUniqueFallback: false,
      tierTwoUniqueBranchFallback: false,
      pullRequestCount: pullRequestCountByBranchId.get(link.targetId) ?? 0,
      branchEvidence: false,
    };
    for (const ref of commandDerivedSessionPrRefsFromMetadata(link.metadata)) {
      admission.exactIdentities.add(
        sessionPrIdentityKey(ref.repositoryFullName, ref.prNumber)
      );
    }

    const parsed = parseSessionPrLinkMetadata(link.metadata);
    admission.legacyUniqueFallback ||= allowsLegacyUniqueBranchPrFallback(
      link.metadata,
      parsed
    );
    const tierTwo = isTierTwoUniqueBranchFallbackLink(link, parsed);
    admission.tierTwoUniqueBranchFallback ||= tierTwo;
    admission.branchEvidence ||= tierTwo;
    byBranchId.set(link.targetId, admission);
  }
  return byBranchId;
}

export type AdmittedBranchPrs = {
  identities: ReadonlySet<string>;

  legacyUniqueFallback: boolean;

  tierTwoUniqueBranchFallback: boolean;
};

export function linkDeclaresAdmittedPr(
  metadata: unknown,
  admitted: AdmittedBranchPrs | undefined,
  branchParticipation?: string | null
): boolean {
  if (!admitted) {
    return false;
  }
  for (const ref of commandDerivedSessionPrRefsFromMetadata(metadata)) {
    if (
      admitted.identities.has(
        sessionPrIdentityKey(ref.repositoryFullName, ref.prNumber)
      )
    ) {
      return true;
    }
  }

  return (
    (admitted.legacyUniqueFallback &&
      allowsLegacyUniqueBranchPrFallback(metadata)) ||
    (admitted.tierTwoUniqueBranchFallback &&
      isTierTwoUniqueBranchFallbackLink({ metadata, branchParticipation })) ||
    (admitted.legacyUniqueFallback && isNonProseSessionBranchLink(metadata))
  );
}

function allowsLegacyUniqueBranchPrFallback(
  metadata: unknown,
  parsed = parseSessionPrLinkMetadata(metadata)
): boolean {
  return (
    parsed?.linkKind === SessionArtifactLinkKind.SessionPr &&
    allowsUniqueBranchPrFallback(metadata)
  );
}

function canAdmitTierTwoUniqueBranch(
  detail: SessionLinkedPrDetail,
  admission: SessionPrBranchAdmission
): boolean {
  return (
    detail.repositoryId === null &&
    detail.number !== null &&
    admission.pullRequestCount === 1
  );
}

function isTierTwoUniqueBranchFallbackLink(
  link: { metadata: unknown; branchParticipation?: string | null },
  metadata = parseSessionPrLinkMetadata(link.metadata)
): boolean {
  if (!metadata) {
    return false;
  }
  const branchParticipation =
    link.branchParticipation ?? metadata.branchParticipation ?? null;
  return (
    hasSessionBranchLinkKind(metadata) &&
    isWritableBranchParticipation(branchParticipation) &&
    !isProseDerivedLinkMethod(metadata.method)
  );
}

function hasSessionBranchLinkKind(
  metadata: NonNullable<ReturnType<typeof parseSessionPrLinkMetadata>>
): boolean {
  return (
    metadata.linkKind === SessionArtifactLinkKind.SessionBranch ||
    metadata.linkKinds?.includes(SessionArtifactLinkKind.SessionBranch) === true
  );
}

function isWritableBranchParticipation(value: string | null): boolean {
  return value === null || value === BranchParticipationKind.Wrote;
}

function isProseDerivedLinkMethod(method: string | undefined): boolean {
  return (
    method === ArtifactRefMethod.PrMentionInProse ||
    method === ArtifactRefMethod.BranchMentionInProse
  );
}

const MAX_DATE_MS = 8.64e15;

function mergedPrDetailSql(window: DeliveryWindow | null): Prisma.Sql {
  const bounds: Prisma.Sql[] = [];
  if (window) {
    bounds.push(Prisma.sql`p.merged_at >= ${new Date(window.start)}`);
    if (window.end < MAX_DATE_MS) {
      bounds.push(Prisma.sql`p.merged_at <= ${new Date(window.end)}`);
    }
  }
  return Prisma.join(
    [
      Prisma.sql`p.last_verified_at IS NOT NULL`,
      Prisma.sql`p.pr_state = ${GitHubPRState.Merged}::"GitHubPRState"`,
      Prisma.sql`p.merged_at IS NOT NULL`,
      ...bounds,
    ],
    " AND "
  );
}

const sessionPrSetLinkMetadataSchema = z.looseObject({
  linkKind: z.unknown().optional(),
  linkKinds: z.unknown().optional(),
});

export function isSessionLinkedPopulationLink(metadata: unknown): boolean {
  const parsed = sessionPrSetLinkMetadataSchema.safeParse(metadata);
  if (!parsed.success) {
    return false;
  }
  const { linkKind, linkKinds } = parsed.data;
  if (
    linkKind === SessionArtifactLinkKind.SessionPr ||
    (Array.isArray(linkKinds) &&
      linkKinds.includes(SessionArtifactLinkKind.SessionPrSet))
  ) {
    return true;
  }
  return isNonProseSessionBranchLink(metadata);
}
