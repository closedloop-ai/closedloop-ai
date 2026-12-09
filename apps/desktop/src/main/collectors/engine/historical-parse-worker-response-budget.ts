import { isDeepStrictEqual } from "node:util";
import { isPlainRecord } from "@repo/lib/security/plain-record";
import type {
  NormalizedSession,
  NormalizedTokenRecord,
  NormalizedTokenSeriesTruncation,
} from "../types.js";
import {
  clampSessionPayloads,
  HistoricalParseWorkerLimits,
  MIN_RESPONSE_TEXT_CAP,
  shrinkSessionText,
} from "./historical-parse-worker-limits-and-clamping.js";

const MAX_WORKER_SESSIONS_PER_SOURCE =
  HistoricalParseWorkerLimits.maxWorkerSessionsPerSource;
const MAX_SESSION_ARRAY_ITEMS =
  HistoricalParseWorkerLimits.maxSessionArrayItems;
const MAX_LONG_TEXT_LENGTH = HistoricalParseWorkerLimits.maxLongTextLength;

export function clampSessionsForWorkerResponse(
  sessions: NormalizedSession[]
): ClampedWorkerSessions {
  const limited = sessions
    .slice(0, MAX_WORKER_SESSIONS_PER_SOURCE)
    .map((session) => sliceSessionArrays(session, MAX_SESSION_ARRAY_ITEMS));
  let clamped = limited.map((session) =>
    markPayloadClamped(session, clampSessionPayloads(session))
  );
  let working = shrinkArraysToBudget(clamped, sessions);
  let textCap: number = MAX_LONG_TEXT_LENGTH;
  while (textCap > MIN_RESPONSE_TEXT_CAP && !fitsResponseBudget(working)) {
    textCap = Math.max(MIN_RESPONSE_TEXT_CAP, Math.floor(textCap / 2));
    clamped = limited.map((session) =>
      markPayloadClamped(
        session,
        shrinkSessionText(clampSessionPayloads(session), textCap)
      )
    );
    working = shrinkArraysToBudget(clamped, sessions);
  }
  return dropSessionsToBudget(working, sessions.length);
}

export function fitsResponseBudget(sessions: NormalizedSession[]): boolean {
  return fitsResponseSummary(summarizeWorkerResponsePayload(sessions));
}

function fitsResponseSummary(summary: {
  arrayItems: number;
  textBytes: number;
}): boolean {
  return (
    summary.arrayItems <=
      HistoricalParseWorkerLimits.maxWorkerResponseArrayItems &&
    summary.textBytes <= HistoricalParseWorkerLimits.maxWorkerResponseTextBytes
  );
}

export function summarizeWorkerResponsePayload(value: unknown): {
  arrayItems: number;
  textBytes: number;
} {
  if (typeof value === "string") {
    return { arrayItems: 0, textBytes: Buffer.byteLength(value) };
  }
  if (Array.isArray(value)) {
    return value.reduce(
      (summary, item) => {
        const child = summarizeWorkerResponsePayload(item);
        return {
          arrayItems: summary.arrayItems + 1 + child.arrayItems,
          textBytes: summary.textBytes + child.textBytes,
        };
      },
      { arrayItems: 0, textBytes: 0 }
    );
  }
  if (isPlainRecord(value)) {
    return Object.entries(value).reduce(
      (summary, [key, item]) => {
        const child = summarizeWorkerResponsePayload(item);
        return {
          arrayItems:
            summary.arrayItems +
            (BYTE_BUDGETED_FACT_LIST_KEYS.has(key) ? 0 : child.arrayItems),
          textBytes:
            summary.textBytes + Buffer.byteLength(key) + child.textBytes,
        };
      },
      { arrayItems: 0, textBytes: 0 }
    );
  }
  return { arrayItems: 0, textBytes: 0 };
}

function shrinkArraysToBudget(
  clamped: NormalizedSession[],
  originals: NormalizedSession[]
): NormalizedSession[] {
  let limit: number = MAX_SESSION_ARRAY_ITEMS;
  let working = stampTokenSeriesTruncations(clamped, originals);
  while (limit > 0 && !fitsResponseBudget(working)) {
    limit = limit > 1 ? Math.floor(limit / 2) : 0;
    working = stampTokenSeriesTruncations(
      clamped.map((session) => sliceSessionArrays(session, limit)),
      originals
    );
  }
  return working;
}

function dropSessionsToBudget(
  sessions: NormalizedSession[],
  parsedLength: number
): ClampedWorkerSessions {
  if (fitsResponseBudget(sessions)) {
    return withResumePoint(sessions, parsedLength);
  }
  const running = { arrayItems: 0, textBytes: 0 };
  for (const [index, session] of sessions.entries()) {
    const cost = summarizeWorkerResponsePayload([session]);
    running.arrayItems += cost.arrayItems;
    running.textBytes += cost.textBytes;
    if (!fitsResponseSummary(running)) {
      return withResumePoint(
        index === 0 ? sessions : sessions.slice(0, index),
        parsedLength
      );
    }
  }
  return withResumePoint(sessions, parsedLength);
}

function withResumePoint(
  carried: NormalizedSession[],
  parsedLength: number
): ClampedWorkerSessions {
  return carried.length < parsedLength
    ? { sessions: carried, resumeFromIndex: carried.length }
    : { sessions: carried };
}

function stampTokenSeriesTruncations(
  candidates: NormalizedSession[],
  originals: NormalizedSession[]
): NormalizedSession[] {
  return candidates.map((session, index) =>
    withTokenSeriesTruncation(session, originals[index]?.tokenSeries)
  );
}

function sliceSessionArrays(
  session: NormalizedSession,
  limit: number
): NormalizedSession {
  let truncated = false;
  const cut = <Item>(items: Item[]): Item[] => {
    if (items.length > limit) {
      truncated = true;
    }
    return items.slice(0, limit);
  };
  const cutOptional = <Item>(items: Item[] | undefined): Item[] | undefined =>
    items === undefined ? undefined : cut(items);
  const sliced: NormalizedSession = {
    ...session,
    teams: cut(session.teams),
    messageTimestamps: cut(session.messageTimestamps),
    toolUses: cut(session.toolUses),
    ...(session.mcpCallEvidence === undefined
      ? {}
      : { mcpCallEvidence: cut(session.mcpCallEvidence) }),
    plans: cutOptional(session.plans),
    compactions: cut(session.compactions),
    apiErrors: cut(session.apiErrors),
    turnDurations: cut(session.turnDurations),
    toolResultErrors: cut(session.toolResultErrors),
    ...(session.worktreeEntries === undefined
      ? {}
      : { worktreeEntries: cut(session.worktreeEntries) }),
    usageExtras: {
      ...session.usageExtras,
      service_tiers: cut(session.usageExtras.service_tiers),
      speeds: cut(session.usageExtras.speeds),
      inference_geos: cut(session.usageExtras.inference_geos),
      ...(session.usageExtras.efforts === undefined
        ? {}
        : { efforts: cut(session.usageExtras.efforts) }),
    },
    messages: cut(session.messages),
    tokenSeries: cut(session.tokenSeries),
    slashCommands: cut(session.slashCommands),
    skills: cut(session.skills),
    hooks: cut(session.hooks),
    artifacts: {
      ...session.artifacts,
      prs: cut(session.artifacts.prs),
      issues: cut(session.artifacts.issues),
    },
    prLinks: cut(session.prLinks),
  };
  if (session.subagents) {
    sliced.subagents = cut(session.subagents).map((subagent) => ({
      ...subagent,
      ...(subagent.toolUses === undefined
        ? {}
        : { toolUses: cut(subagent.toolUses) }),
      ...(subagent.tokenSeries === undefined
        ? {}
        : { tokenSeries: cut(subagent.tokenSeries) }),
    }));
  }
  if (session.codexLastTokenUsage) {
    sliced.codexLastTokenUsage = cut(session.codexLastTokenUsage);
  }
  if (truncated) {
    sliced.payloadClamped = true;
  }
  return sliced;
}

function markPayloadClamped(
  before: NormalizedSession,
  after: NormalizedSession
): NormalizedSession {
  if (after.payloadClamped === true) {
    return after;
  }
  if (isDeepStrictEqual(before, after)) {
    return after;
  }
  return { ...after, payloadClamped: true };
}

function withTokenSeriesTruncation(
  session: NormalizedSession,
  originalSeries: readonly NormalizedTokenRecord[] | undefined
): NormalizedSession {
  const droppedRecords = Math.max(
    0,
    (originalSeries?.length ?? 0) - session.tokenSeries.length
  );
  if (!(originalSeries && droppedRecords > 0)) {
    return session;
  }
  return {
    ...session,
    tokenSeriesTruncation: {
      droppedRecords,
      droppedTokens: sumTokenRecords(
        originalSeries.slice(session.tokenSeries.length)
      ),
    },
  };
}

export type ClampedWorkerSessions = {
  sessions: NormalizedSession[];
  resumeFromIndex?: number;
};

function sumTokenRecords(
  records: readonly NormalizedTokenRecord[]
): NormalizedTokenSeriesTruncation["droppedTokens"] {
  const total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const record of records) {
    total.input += record.input;
    total.output += record.output;
    total.cacheRead += record.cacheRead;
    total.cacheWrite += record.cacheWrite;
  }
  return total;
}

const BYTE_BUDGETED_FACT_LIST_KEYS: ReadonlySet<string> = new Set([
  "nestedSlugs",
  "shellOperationIds",
]);
