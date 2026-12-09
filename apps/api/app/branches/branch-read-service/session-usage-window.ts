import { sessionCostIsNumeric } from "@repo/api/src/agent-session-filters";
import {
  type BranchPageDetail,
  BranchParticipationKind,
} from "@repo/api/src/types/branch";
import {
  aggregateBranchCostCompleteness,
  type BranchCostCompletenessResult,
  type BranchCostEvidenceContribution,
} from "@repo/api/src/types/branch-usage";
import {
  deriveBranchParticipationFromMetadata,
  parseSessionPrLinkMetadata,
} from "@repo/api/src/types/session-artifact-link";
import type { PrismaClient } from "@repo/database";
import { deriveBranchLifecyclePhaseSegments } from "@repo/lib/branches/branch-lifecycle-phase";
import type { BranchPhaseLifecycleEvent } from "@repo/lib/branches/branch-phase-attribution";
import { resolveSessionEventEvidence } from "../branch-session-cost-evidence";
import {
  foldLinksToLogicalSessions,
  readLogicalSessionExtraSpend,
  withLogicalSessionLifetimeUsage,
  withLogicalSessionWindowedSpend,
} from "./logical-session-links";
import type { OwnerProfile } from "./owner-attribution";
import { readCachedBranchLifetimeUsage } from "./session-lifetime-usage-cache";
import {
  type LinkedSession,
  readSessionUsageLinks,
  SESSION_USAGE_BRANCH_ID_CHUNK_SIZE,
  type SessionUsageLink,
  type SessionUsageLinkReadClient,
} from "./session-usage-link-read";

export type SessionUsageDateWindow = {
  cacheScopeKey?: string;
  startDate?: Date;
  endDate?: Date;
};

export type WindowedSessionSpend = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd: number;
};

export type ResolvedSessionSpend = WindowedSessionSpend & {
  hasPricedCost: boolean;
};

export function sessionUsageDateWindow(query: {
  evaluationNow?: Date;
  startDate?: Date;
  endDate?: Date;
}): SessionUsageDateWindow | undefined {
  if (!(query.startDate || query.endDate)) {
    return;
  }
  return {
    ...(query.evaluationNow
      ? { cacheScopeKey: query.evaluationNow.toISOString() }
      : {}),
    startDate: query.startDate,
    endDate: query.endDate,
  };
}

export function tokenEventInDateWindow(
  eventCreatedAt: Date | null | undefined,
  dateWindow: SessionUsageDateWindow | undefined
): boolean {
  if (!(dateWindow?.startDate || dateWindow?.endDate)) {
    return true;
  }
  if (!eventCreatedAt) {
    return false;
  }
  if (dateWindow.startDate && eventCreatedAt < dateWindow.startDate) {
    return false;
  }
  if (dateWindow.endDate && eventCreatedAt > dateWindow.endDate) {
    return false;
  }
  return true;
}

export type SessionSpendEvent = {
  agentSessionId: string;
  eventCreatedAt: Date | null;
  inputTokens: bigint | number;
  outputTokens: bigint | number;
  cacheReadTokens: bigint | number;
  cacheWriteTokens: bigint | number;
  estimatedCost: { toString(): string } | number | null;
};

export function windowedSpendBySession(
  events: readonly SessionSpendEvent[],
  dateWindow: SessionUsageDateWindow | undefined
): Map<string, ResolvedSessionSpend> {
  const bySession = new Map<string, ResolvedSessionSpend>();
  for (const event of events) {
    if (!tokenEventInDateWindow(event.eventCreatedAt, dateWindow)) {
      continue;
    }
    const spend = bySession.get(event.agentSessionId) ?? emptyWindowedSpend();
    spend.inputTokens += Number(event.inputTokens);
    spend.outputTokens += Number(event.outputTokens);
    spend.cacheReadTokens += Number(event.cacheReadTokens);
    spend.cacheWriteTokens += Number(event.cacheWriteTokens);
    spend.estimatedCostUsd += numberFromDecimal(event.estimatedCost);
    spend.hasPricedCost ||= hasValidPricedCost(event.estimatedCost);
    bySession.set(event.agentSessionId, spend);
  }
  return bySession;
}

export function emptyWindowedSpend(): ResolvedSessionSpend {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCostUsd: 0,
    hasPricedCost: false,
  };
}

export function totalSessionSpend(spend: WindowedSessionSpend): number {
  return (
    spend.inputTokens +
    spend.outputTokens +
    spend.cacheReadTokens +
    spend.cacheWriteTokens +
    spend.estimatedCostUsd
  );
}

export type SessionUsageClient = SessionUsageLinkReadClient &
  Pick<PrismaClient, "$queryRaw" | "agentSessionTokenEvent">;

export async function getSessionUsageWithCostCompleteness(
  db: SessionUsageClient,
  organizationId: string,
  branchIds: string[],
  dateWindow: SessionUsageDateWindow | undefined
): Promise<{
  usageByBranch: Map<string, SessionUsage>;
  costCompleteness: BranchCostCompletenessResult;
}> {
  const costEvidence: BranchCostEvidenceContribution[] = [];
  const usageByBranch = await getSessionUsageByBranch(
    db,
    organizationId,
    branchIds,
    { dateWindow, costEvidenceOut: costEvidence }
  );
  return {
    usageByBranch,
    costCompleteness: aggregateBranchCostCompleteness(costEvidence),
  };
}

export async function getSessionUsageByBranch(
  db: SessionUsageClient,
  organizationId: string,
  branchIds: string[],
  options: {
    dateWindow?: SessionUsageDateWindow;
    lifetimeOut?: Map<string, SessionUsage>;
    costEvidenceOut?: BranchCostEvidenceContribution[];
    identityEvidenceOut?: SessionBranchIdentityEvidence[];
    includeLifecycleEvents?: boolean;
    includeSessionPhaseSegments?: boolean;
  } = {}
): Promise<Map<string, SessionUsage>> {
  const usageByBranch = new Map<string, SessionUsage>();
  const seenSessionIdsByBranch = new Map<string, Set<string>>();
  const allLinks: SessionUsageLink[] = [];
  for (
    let start = 0;
    start < branchIds.length;
    start += SESSION_USAGE_BRANCH_ID_CHUNK_SIZE
  ) {
    const idChunk = branchIds.slice(
      start,
      start + SESSION_USAGE_BRANCH_ID_CHUNK_SIZE
    );
    const links = await readSessionUsageLinks(db, organizationId, idChunk, {
      includeReviewedIdentityEvidence:
        options.identityEvidenceOut !== undefined,
    });
    for (const link of links) {
      allLinks.push(link);
      if (link.source.session) {
        options.identityEvidenceOut?.push({
          targetId: link.targetId,
          sourceId: link.sourceId,
          branchParticipationMethod: link.branchParticipationMethod,
          branchParticipationObservedAt: link.branchParticipationObservedAt,
        });
      }
    }
  }
  const logicalLinks = await foldLinksToLogicalSessions(
    db,
    organizationId,
    allLinks
  );
  const sessionById = new Map<string, LinkedSession>();
  for (const link of logicalLinks) {
    const participation = branchParticipationForLink(link);
    if (
      link.source.session &&
      participation !== BranchParticipationKind.Reviewed
    ) {
      sessionById.set(link.source.session.artifactId, link.source.session);
    }
  }
  const eventEvidence =
    options.dateWindow || options.costEvidenceOut
      ? await resolveSessionEventEvidence(
          db,
          organizationId,
          [...sessionById.values()],
          options.dateWindow,
          { includeCostEvidence: options.costEvidenceOut !== undefined }
        )
      : { contributions: [] };
  options.costEvidenceOut?.push(...eventEvidence.contributions);
  const extraSpend = await readLogicalSessionExtraSpend(
    db,
    organizationId,
    [...sessionById.values()],
    options.dateWindow
  );
  const usageLinks = withLogicalSessionLifetimeUsage(
    logicalLinks,
    extraSpend.lifetime
  );
  foldLinksIntoUsage(usageByBranch, seenSessionIdsByBranch, usageLinks, {
    includeLifecycleEvents: options.includeLifecycleEvents,
    includeSessionPhaseSegments: options.includeSessionPhaseSegments,
    dateWindow: options.dateWindow,
    windowedSpend: withLogicalSessionWindowedSpend(
      eventEvidence.windowedSpend,
      extraSpend.windowed
    ),
  });
  if (options.lifetimeOut && eventEvidence.windowedSpend !== undefined) {
    foldLinksIntoUsage(options.lifetimeOut, new Map(), usageLinks, {
      includeLifecycleEvents: options.includeLifecycleEvents,
      includeSessionPhaseSegments: options.includeSessionPhaseSegments,
    });
  }
  return usageByBranch;
}

function foldLinksIntoUsage(
  usageByBranch: Map<string, SessionUsage>,
  seenSessionIdsByBranch: Map<string, Set<string>>,
  links: readonly SessionUsageLink[],
  options: {
    includeLifecycleEvents?: boolean;
    includeSessionPhaseSegments?: boolean;
    dateWindow?: SessionUsageDateWindow;
    windowedSpend?: Map<string, ResolvedSessionSpend>;
  }
): void {
  for (const link of links) {
    const usage = usageByBranch.get(link.targetId) ?? emptyUsage();
    let seenSessionIds = seenSessionIdsByBranch.get(link.targetId);
    if (!seenSessionIds) {
      seenSessionIds = new Set<string>();
      seenSessionIdsByBranch.set(link.targetId, seenSessionIds);
    }
    accumulateSessionLink(usage, link, seenSessionIds, {
      includeLifecycleEvents: options.includeLifecycleEvents,
      includeSessionPhaseSegments: options.includeSessionPhaseSegments,
      dateWindow: options.dateWindow,
      windowedSpend: options.windowedSpend,
    });
    usageByBranch.set(link.targetId, usage);
  }
}

export async function getBranchLifetimeUsage(
  db: SessionUsageClient,
  organizationId: string,
  branchIds: string[],
  dateWindow: SessionUsageDateWindow | undefined,
  identityEvidenceOut?: SessionBranchIdentityEvidence[],
  options: {
    includeLifecycleEvents?: boolean;
    includeSessionPhaseSegments?: boolean;
  } = {}
): Promise<{
  windowed: Map<string, SessionUsage>;
  lifetime: Map<string, SessionUsage>;
}> {
  const includeLifecycleEvents = options.includeLifecycleEvents !== false;
  const includeSessionPhaseSegments =
    options.includeSessionPhaseSegments !== false;
  const result = await readCachedBranchLifetimeUsage({
    organizationId,
    branchIds,
    dateWindow,
    includeLifecycleEvents,
    includeSessionPhaseSegments,
    needsIdentityEvidence: identityEvidenceOut !== undefined,
    read: (cachedIdentityEvidenceOut) =>
      readBranchLifetimeUsage(
        db,
        organizationId,
        branchIds,
        dateWindow,
        cachedIdentityEvidenceOut,
        {
          includeLifecycleEvents,
          includeSessionPhaseSegments,
        }
      ),
  });
  identityEvidenceOut?.push(...result.identityEvidence);
  return { windowed: result.windowed, lifetime: result.lifetime };
}

async function readBranchLifetimeUsage(
  db: SessionUsageClient,
  organizationId: string,
  branchIds: string[],
  dateWindow: SessionUsageDateWindow | undefined,
  identityEvidenceOut?: SessionBranchIdentityEvidence[],
  options: {
    includeLifecycleEvents?: boolean;
    includeSessionPhaseSegments?: boolean;
  } = {}
): Promise<{
  windowed: Map<string, SessionUsage>;
  lifetime: Map<string, SessionUsage>;
}> {
  if (dateWindow === undefined) {
    const windowed = await getSessionUsageByBranch(
      db,
      organizationId,
      branchIds,
      {
        identityEvidenceOut,
        includeLifecycleEvents: options.includeLifecycleEvents,
        includeSessionPhaseSegments: options.includeSessionPhaseSegments,
      }
    );
    return { windowed, lifetime: windowed };
  }
  const lifetime = new Map<string, SessionUsage>();
  const windowed = await getSessionUsageByBranch(
    db,
    organizationId,
    branchIds,
    {
      dateWindow,
      lifetimeOut: lifetime,
      identityEvidenceOut,
      includeLifecycleEvents: options.includeLifecycleEvents,
      includeSessionPhaseSegments: options.includeSessionPhaseSegments,
    }
  );
  return { windowed, lifetime };
}

export type SessionBranchIdentityEvidence = {
  targetId: string;
  sourceId: string;
  branchParticipationMethod: string | null;
  branchParticipationObservedAt: Date | null;
};

function accumulateSessionLink(
  usage: SessionUsage,
  link: SessionUsageLink,
  seenSessionIds: Set<string>,
  options: {
    includeLifecycleEvents?: boolean;
    includeSessionPhaseSegments?: boolean;
    dateWindow?: SessionUsageDateWindow;
    windowedSpend?: Map<string, ResolvedSessionSpend>;
  } = {}
): void {
  const session = link.source.session;
  if (!session) {
    return;
  }
  const participation = branchParticipationForLink(link);
  if (participation === BranchParticipationKind.Reviewed) {
    return;
  }
  const windowed = Boolean(
    options.dateWindow?.startDate || options.dateWindow?.endDate
  );
  const spend = resolveSessionSpend(session, options.windowedSpend, windowed);
  const hasWindowedSpend = totalSessionSpend(spend) > 0;
  const reportsCost = spend.hasPricedCost && (!windowed || hasWindowedSpend);
  const usesWindowedTokens = windowed;
  const isFirstSessionEvidence = !seenSessionIds.has(link.sourceId);
  const writeSessionIds = usage.writeSessionIds ?? new Set<string>();
  usage.writeSessionIds = writeSessionIds;
  const sessionRowsById =
    usage.sessionRowsById ??
    new Map(usage.sessions.map((row) => [row.sessionId, row]));
  usage.sessionRowsById = sessionRowsById;
  if (isFirstSessionEvidence) {
    seenSessionIds.add(link.sourceId);
    usage.sessionIds.push(link.sourceId);
  }
  if (!writeSessionIds.has(link.sourceId)) {
    writeSessionIds.add(link.sourceId);
    recordDistinctSessionOwner(usage, session);
  }
  appendLifecycleEventsIfEnabled(usage, link.sourceId, link, options);
  if (!isFirstSessionEvidence) {
    const existingSession = sessionRowsById.get(link.sourceId);
    if (existingSession) {
      mergeSessionParticipation(existingSession, participation);
      attachPhaseSegmentsIfEnabled(existingSession, usage, session, options);
    }
    return;
  }
  const sessionRow = buildSessionUsageRow(link, session, {
    participation,
    reportsCost,
    usesWindowedTokens,
    spend,
  });
  attachPhaseSegmentsIfEnabled(sessionRow, usage, session, options);
  usage.sessions.push(sessionRow);
  sessionRowsById.set(link.sourceId, sessionRow);
  recordSessionPresentationFacts(usage, link, session);
  if (reportsCost && spend.hasPricedCost) {
    usage.hasPricedCost = true;
  }
  usage.sessionBillingModeById.set(
    session.artifactId,
    session.billingMode ?? null
  );
  usage.inputTokens += spend.inputTokens;
  usage.outputTokens += spend.outputTokens;
  usage.cacheReadTokens += spend.cacheReadTokens;
  usage.cacheWriteTokens += spend.cacheWriteTokens;
  usage.estimatedCostUsd += spend.estimatedCostUsd;
}

function resolveSessionSpend(
  session: LinkedSession,
  windowedSpend: Map<string, ResolvedSessionSpend> | undefined,
  windowed: boolean
): ResolvedSessionSpend {
  if (windowed) {
    return windowedSpend?.get(session.artifactId) ?? emptyWindowedSpend();
  }
  return {
    inputTokens: Number(session.inputTokens),
    outputTokens: Number(session.outputTokens),
    cacheReadTokens: Number(session.cacheReadTokens),
    cacheWriteTokens: Number(session.cacheWriteTokens),
    estimatedCostUsd: numberFromDecimal(session.estimatedCost),
    hasPricedCost: sessionHasNumericCost(session),
  };
}

function recordDistinctSessionOwner(
  usage: SessionUsage,
  session: LinkedSession
): void {
  usage.sessionOwnerById.set(session.artifactId, session.ownerUserId ?? null);
}

function buildSessionUsageRow(
  link: SessionUsageLink,
  session: LinkedSession,
  flags: {
    participation: BranchParticipationKind | undefined;
    reportsCost: boolean;
    usesWindowedTokens: boolean;
    spend: WindowedSessionSpend;
  }
): SessionUsage["sessions"][number] {
  const { participation, reportsCost, usesWindowedTokens, spend } = flags;
  const tokens = usesWindowedTokens
    ? spend
    : {
        inputTokens: Number(session.inputTokens),
        outputTokens: Number(session.outputTokens),
        cacheReadTokens: Number(session.cacheReadTokens),
        cacheWriteTokens: Number(session.cacheWriteTokens),
      };
  return {
    sessionId: session.artifactId,
    slug: link.source.slug,
    name: link.source.name,
    navigableRef: link.source.slug ?? session.artifactId,
    ...(session.externalSessionId
      ? { externalSessionId: session.externalSessionId }
      : {}),
    harness: session.harness,
    startedAt: toIso(session.sessionStartedAt),
    endedAt: session.sessionEndedAt ? toIso(session.sessionEndedAt) : null,
    isPrimary: false,
    estimatedCostUsd: reportsCost ? spend.estimatedCostUsd : null,
    inputTokens: tokens.inputTokens,
    outputTokens: tokens.outputTokens,
    cacheReadTokens: tokens.cacheReadTokens,
    cacheWriteTokens: tokens.cacheWriteTokens,
    ...(participation ? { participation } : {}),
    ownerUserId: session.ownerUserId ?? null,
    ownerUserName: null,
  };
}

export function branchParticipationForLink(
  link: Pick<SessionUsageLink, "branchParticipation" | "metadata">
) {
  if (link.branchParticipation === BranchParticipationKind.Wrote) {
    return BranchParticipationKind.Wrote;
  }
  if (link.branchParticipation === BranchParticipationKind.Reviewed) {
    return BranchParticipationKind.Reviewed;
  }
  return deriveBranchParticipationFromMetadata(
    parseSessionPrLinkMetadata(link.metadata)
  );
}

function mergeSessionParticipation(
  session: SessionUsage["sessions"][number],
  participation: BranchParticipationKind | undefined
): void {
  if (
    participation === BranchParticipationKind.Wrote &&
    session.participation !== BranchParticipationKind.Wrote
  ) {
    session.participation = BranchParticipationKind.Wrote;
  }
}

function attachMergedLifecyclePhaseSegments(
  row: SessionUsage["sessions"][number],
  usage: SessionUsage,
  session: LinkedSession
): void {
  const events = usage.lifecycleEventsBySession?.get(session.artifactId) ?? [];
  const phaseSegments = deriveBranchLifecyclePhaseSegments({
    events,
    sessionStartedAt: toIso(session.sessionStartedAt),
    sessionEndedAt: session.sessionEndedAt
      ? toIso(session.sessionEndedAt)
      : null,
  });
  if (phaseSegments.length > 0) {
    row.phaseSegments = phaseSegments;
  }
}

function appendLifecycleEventsIfEnabled(
  usage: SessionUsage,
  sessionId: string,
  link: Pick<SessionUsageLink, "metadata">,
  options: {
    includeLifecycleEvents?: boolean;
  }
): void {
  if (options.includeLifecycleEvents === false) {
    return;
  }
  appendLifecycleEvents(usage, sessionId, link);
}

function attachPhaseSegmentsIfEnabled(
  row: SessionUsage["sessions"][number],
  usage: SessionUsage,
  session: LinkedSession,
  options: {
    includeLifecycleEvents?: boolean;
    includeSessionPhaseSegments?: boolean;
  }
): void {
  if (
    options.includeLifecycleEvents === false ||
    options.includeSessionPhaseSegments === false
  ) {
    return;
  }
  attachMergedLifecyclePhaseSegments(row, usage, session);
}

export function emptyUsage(): SessionUsage {
  return {
    sessionIds: [],
    sessions: [],
    sessionOwnerById: new Map(),
    sessionBillingModeById: new Map(),
    sessionDisplayInputsById: new Map(),
    sessionOwnerProfileById: new Map(),
    lifecycleEventsBySession: new Map(),
    sessionRowsById: new Map(),
    writeSessionIds: new Set(),
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCostUsd: 0,
    hasPricedCost: false,
  };
}

export function numberFromDecimal(
  value: { toString(): string } | number | null
): number {
  if (value === null) {
    return 0;
  }
  return typeof value === "number" ? value : Number(value.toString());
}

export function toIso(value: Date): string {
  return value.toISOString();
}

export type SessionDisplayInputs = {
  status: string;
  awaitingInputSince: Date | null;
  sessionEndedAt: Date | null;
  lastActivityAt?: Date | null;
  sessionStartedAt?: Date | null;
  endsWithError?: boolean | null;
};

export type SessionUsage = UsageTotals & {
  hasPricedCost: boolean;
  sessionIds: string[];
  sessions: BranchPageDetail["sessions"];
  lifecycleEventsBySession?: Map<string, BranchPhaseLifecycleEvent[]>;
  sessionOwnerById: Map<string, string | null>;
  sessionBillingModeById: Map<string, string | null>;
  sessionDisplayInputsById: Map<string, SessionDisplayInputs>;
  sessionOwnerProfileById: Map<string, OwnerProfile>;
  sessionRowsById?: Map<string, BranchPageDetail["sessions"][number]>;
  writeSessionIds?: Set<string>;
};

function appendLifecycleEvents(
  usage: SessionUsage,
  sessionId: string,
  link: Pick<SessionUsageLink, "metadata">
): void {
  const events = parseSessionPrLinkMetadata(
    link.metadata
  )?.branchLifecycleEvents;
  if (!(events && events.length > 0)) {
    return;
  }
  const lifecycleEventsBySession =
    usage.lifecycleEventsBySession ??
    new Map<string, BranchPhaseLifecycleEvent[]>();
  const existing = lifecycleEventsBySession.get(sessionId) ?? [];
  const seenEvents = new Set(existing.map(branchLifecycleEventIdentity));
  for (const event of events) {
    const next = {
      ...event,
      method: parseSessionPrLinkMetadata(link.metadata)?.method,
    };
    const identity = branchLifecycleEventIdentity(next);
    if (!seenEvents.has(identity)) {
      seenEvents.add(identity);
      existing.push(next);
    }
  }
  lifecycleEventsBySession.set(sessionId, existing);
  usage.lifecycleEventsBySession = lifecycleEventsBySession;
}

function branchLifecycleEventIdentity(
  event: BranchPhaseLifecycleEvent
): string {
  return [
    event.kind,
    event.observedAt ?? "",
    event.evidenceId ?? "",
    event.method ?? "",
  ].join("\u0000");
}

export type UsageTotals = WindowedSessionSpend;

function hasValidPricedCost(
  value: { toString(): string } | number | null
): boolean {
  if (value === null) {
    return false;
  }
  const cost = numberFromDecimal(value);
  return Number.isFinite(cost) && cost >= 0;
}

function sessionHasNumericCost(session: LinkedSession): boolean {
  if (!hasValidPricedCost(session.estimatedCost)) {
    return false;
  }
  const estimatedCost = numberFromDecimal(session.estimatedCost);
  return sessionCostIsNumeric({
    estimatedCost,
    billingMode: session.billingMode,
    turns: session.turns,
    inputTokens: Number(session.inputTokens),
    outputTokens: Number(session.outputTokens),
    cacheReadTokens: Number(session.cacheReadTokens),
    cacheWriteTokens: Number(session.cacheWriteTokens),
    toolUseCount: session.toolUseCount,
    componentInvocationCount: session.componentInvocationCount,
  });
}

function recordSessionPresentationFacts(
  usage: SessionUsage,
  link: SessionUsageLink,
  session: LinkedSession
): void {
  usage.sessionDisplayInputsById.set(session.artifactId, {
    status: link.source.status,
    awaitingInputSince: session.awaitingInputSince ?? null,
    sessionEndedAt: session.sessionEndedAt,
    lastActivityAt: session.lastActivityAt ?? null,
    sessionStartedAt: session.sessionStartedAt,
    endsWithError: session.endsWithError ?? null,
  });
}
