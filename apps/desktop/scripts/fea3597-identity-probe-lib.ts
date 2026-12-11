export type OldRuleCounts = {
  human: number;
  agent: number;
};

export const RULING_AGENT_COUNTS: Readonly<Record<string, number>> =
  Object.freeze({
    "6d6d2e80": 82,
    "56f2ab4a": 65,
    cc6c71e9: 25,
  });

export type RulingFlag = {
  label: string;
  mismatch: boolean;
};

export function oldRule(meta: Record<string, unknown>): OldRuleCounts {
  const messages = Array.isArray(meta.messages) ? meta.messages : [];
  const entrypoint =
    typeof meta.entrypoint === "string" ? meta.entrypoint.toLowerCase() : "";
  const permissionMode =
    typeof meta.permissionMode === "string" ? meta.permissionMode : "";
  const headless =
    entrypoint.startsWith("sdk-") ||
    entrypoint.includes("exec") ||
    permissionMode === "bypassPermissions";
  let human = 0;
  let agent = 0;
  for (const el of messages) {
    if (typeof el !== "object" || el === null || Array.isArray(el)) {
      continue;
    }
    const { role, timestamp } = el as { role?: unknown; timestamp?: unknown };
    if (role !== "human" && role !== "assistant") {
      continue;
    }
    if (typeof timestamp !== "string" && typeof timestamp !== "number") {
      continue;
    }
    if (role === "human" && !headless) {
      human += 1;
    } else {
      agent += 1;
    }
  }
  return { human, agent };
}

export function rulingFlag(
  shortId: string,
  newAgent: number,
  expectedByShortId: Readonly<Record<string, number>> = RULING_AGENT_COUNTS
): RulingFlag {
  if (!Object.hasOwn(expectedByShortId, shortId)) {
    return { label: "", mismatch: false };
  }
  const expected = expectedByShortId[shortId];
  if (expected === undefined) {
    return { label: "", mismatch: false };
  }
  if (expected === newAgent) {
    return { label: `  ✓ ruling ${expected}`, mismatch: false };
  }
  return { label: `  ✗ ruling expected ${expected} — FAIL`, mismatch: true };
}

export function deriveHasTokenEvents(meta: Record<string, unknown>): boolean {
  const series = Array.isArray(meta.tokenSeries) ? meta.tokenSeries : [];
  if (series.length > 0) {
    return series.some(
      (e) =>
        typeof e === "object" &&
        e !== null &&
        !Array.isArray(e) &&
        Boolean((e as Record<string, unknown>).timestamp)
    );
  }
  const tbm = meta.tokensByModel;
  if (typeof tbm !== "object" || tbm === null || Array.isArray(tbm)) {
    return false;
  }
  return Object.keys(tbm as object).length > 0;
}

export type AgentOracleCounts = {
  qualifying: number;
  parentOnly: number;
  marked: number;
};

export function countAgentOracleEntries(
  meta: Record<string, unknown>
): AgentOracleCounts {
  const series = Array.isArray(meta.tokenSeries) ? meta.tokenSeries : [];
  let qualifying = 0;
  let parentOnly = 0;
  let marked = 0;
  for (const el of series) {
    if (typeof el !== "object" || el === null || Array.isArray(el)) {
      continue;
    }
    const r = el as { subagentId?: unknown; timestamp?: unknown };
    if (
      !(
        typeof r.timestamp === "string" &&
        Number.isFinite(Date.parse(r.timestamp))
      )
    ) {
      continue;
    }
    qualifying += 1;
    if (r.subagentId === undefined) {
      parentOnly += 1;
    } else {
      marked += 1;
    }
  }
  return { qualifying, parentOnly, marked };
}
