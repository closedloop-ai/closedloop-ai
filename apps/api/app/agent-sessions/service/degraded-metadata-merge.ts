import type { JsonObject } from "@repo/api/src/types/common";
import { METADATA_MESSAGES_TRUNCATED_KEY } from "@repo/lib/session-trace/transcript";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";
import { sanitizeMetadataForPersist } from "./metadata-sanitizer";

export const METADATA_DEGRADED_EVENT = "agent_session_metadata_degraded";

export function resolveWithheldMetadataKeys(
  withheldKeys: readonly string[] | null | undefined
): readonly string[] {
  if (!Array.isArray(withheldKeys)) {
    return EMPTY_WITHHELD_KEYS;
  }
  const usable = new Set<string>();
  for (const key of withheldKeys) {
    if (typeof key === "string") {
      usable.add(key);
    }
  }
  return usable.size === 0 ? EMPTY_WITHHELD_KEYS : [...usable];
}

const EMPTY_WITHHELD_KEYS: readonly string[] = Object.freeze([]);

export function mergeDegradedMetadata(
  input: Readonly<{
    stored: unknown;
    incoming: JsonObject | null;
    withheldKeys: readonly string[];
  }>
): JsonObject | null {
  if (input.withheldKeys.length === 0) {
    return input.incoming;
  }
  const stored = asMetadataObject(input.stored);
  if (stored === null) {
    return input.incoming;
  }
  const merged: Record<string, unknown> = Object.assign(
    Object.create(null),
    input.incoming ?? {}
  );
  let preservedAny = false;
  for (const key of withheldWithMessagesMark(input.withheldKeys)) {
    if (Object.hasOwn(merged, key) || !Object.hasOwn(stored, key)) {
      continue;
    }
    merged[key] = stored[key];
    preservedAny = true;
  }
  if (!preservedAny) {
    return input.incoming;
  }
  return sanitizeMetadataForPersist(merged);
}

function asMetadataObject(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

export async function resolveDegradedMetadataPersist(
  tx: Readonly<{
    sessionDetail: {
      findUnique: (args: {
        where: {
          computeTargetId_externalSessionId: StoredSessionRowKey;
        };
        select: { metadata: true };
      }) => Promise<{ metadata: unknown } | null>;
    };
  }>,
  input: Readonly<{
    storedRowKey: StoredSessionRowKey | null;
    withheldKeys: readonly string[];
    incoming: JsonObject | null;
  }>
): Promise<JsonObject | null> {
  if (input.withheldKeys.length === 0 || input.storedRowKey === null) {
    return input.incoming;
  }
  const row = await tx.sessionDetail.findUnique({
    where: { computeTargetId_externalSessionId: input.storedRowKey },
    select: { metadata: true },
  });
  return mergeDegradedMetadata({
    stored: row?.metadata,
    incoming: input.incoming,
    withheldKeys: input.withheldKeys,
  });
}

export function countDegradedMetadataSessions(
  sessions: readonly Readonly<{
    externalSessionId: string;
    metadataWithheldKeys?: string[] | null;
  }>[],
  committedSessionIds: readonly string[]
): number {
  if (committedSessionIds.length === 0) {
    return 0;
  }
  const committed = new Set(committedSessionIds);
  return sessions.filter(
    (session) =>
      resolveWithheldMetadataKeys(session.metadataWithheldKeys).length > 0 &&
      committed.has(session.externalSessionId)
  ).length;
}

type DegradedMetadataScope = {
  organizationId: string;
  computeTargetId: string;
};

const KEY_DELIMITER = "|";

export const degradedMetadataThrottle =
  new FixedWindowEmissionThrottle<DegradedMetadataScope>({
    onFlush: (scope, occurrences, cause) =>
      emitDegradedMetadataRollup(scope, occurrences, cause),
  });

export function reportDegradedMetadata(
  context: Readonly<DegradedMetadataScope>,
  degradedSessionCount: number
): void {
  if (degradedSessionCount <= 0) {
    return;
  }
  const scope: DegradedMetadataScope = {
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
  };
  try {
    const decision = degradedMetadataThrottle.record(
      buildDegradedMetadataKey(scope),
      scope,
      Date.now()
    );
    if (decision.flushedSuppressedCount > 0) {
      emitDegradedMetadataRollup(
        scope,
        decision.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }
    if (decision.emit) {
      log.warn(METADATA_DEGRADED_EVENT, {
        ...scope,
        degradedSessionCount,
        occurrences: 1,
      });
    }
  } catch (error) {
    log.warn("[agent-sessions] Failed to report degraded session metadata", {
      event: METADATA_DEGRADED_EVENT,
      computeTargetId: scope.computeTargetId,
      error: parseError(error),
    });
  }
}

function buildDegradedMetadataKey(scope: DegradedMetadataScope): string {
  return [scope.organizationId, scope.computeTargetId].join(KEY_DELIMITER);
}

function emitDegradedMetadataRollup(
  scope: DegradedMetadataScope,
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(METADATA_DEGRADED_EVENT, {
    ...scope,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}

type StoredSessionRowKey = {
  computeTargetId: string;
  externalSessionId: string;
};

function withheldWithMessagesMark(
  withheldKeys: readonly string[]
): readonly string[] {
  return withheldKeys.includes("messages")
    ? [...withheldKeys, METADATA_MESSAGES_TRUNCATED_KEY]
    : withheldKeys;
}
