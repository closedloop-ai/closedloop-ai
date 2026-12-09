import type {
  NormalizedSession,
  NormalizedTokenRecord,
} from "../collectors/types.js";

type RawExecutor = {
  $executeRawUnsafe(sql: string, ...values: unknown[]): PromiseLike<number>;
};

export function latestTokenRecordModel(
  tokenSeries: readonly NormalizedTokenRecord[],
  aggregateModels: ReadonlySet<string>
): string | null {
  const parentOwned: NormalizedTokenRecord[] = [];
  const anyOwner: NormalizedTokenRecord[] = [];
  for (const record of tokenSeries) {
    const model = record.model?.trim();
    if (!(model && aggregateModels.has(model))) {
      continue;
    }
    anyOwner.push(record);
    if (record.subagentId === undefined) {
      parentOwned.push(record);
    }
  }
  const candidates = parentOwned.length > 0 ? parentOwned : anyOwner;
  return selectLatestModel(candidates);
}

function selectLatestModel(
  candidates: readonly NormalizedTokenRecord[]
): string | null {
  const distinct = new Set(candidates.map((record) => record.model.trim()));
  if (distinct.size === 0) {
    return null;
  }
  const [only] = distinct;
  if (distinct.size === 1 && only !== undefined) {
    return only;
  }
  let latestModel: string | null = null;
  let latestTime = Number.NEGATIVE_INFINITY;
  for (const record of candidates) {
    const time = Date.parse(record.timestamp);
    if (Number.isNaN(time)) {
      continue;
    }
    if (time >= latestTime) {
      latestTime = time;
      latestModel = record.model.trim();
    }
  }
  return latestModel;
}

export function usableAggregateModels(session: NormalizedSession): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const rawKey of Object.keys(session.tokensByModel ?? {})) {
    const key = rawKey.trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}

export async function backfillSessionModel(
  tx: RawExecutor,
  session: NormalizedSession,
  tokenSeries: readonly NormalizedTokenRecord[],
  now: string
): Promise<void> {
  const modelKeys = usableAggregateModels(session);
  if (session.model || modelKeys.length === 0) {
    return;
  }
  const derivedModel =
    modelKeys.length === 1
      ? (modelKeys[0] ?? null)
      : latestTokenRecordModel(tokenSeries, new Set(modelKeys));
  const repairable = repairableStoredModels(session, tokenSeries);

  if (derivedModel === null) {
    await tx.$executeRawUnsafe(
      `UPDATE sessions SET model = NULL, updated_at = $1 WHERE id = $2 AND model IN (${placeholders(repairable, 2)})`,
      now,
      session.sessionId,
      ...repairable
    );
    return;
  }

  await tx.$executeRawUnsafe(
    `UPDATE sessions SET model = $1, updated_at = $2 WHERE id = $3 AND (model IS NULL OR (model <> $1 AND model IN (${placeholders(repairable, 3)})))`,
    derivedModel,
    now,
    session.sessionId,
    ...repairable
  );
}

export function repairableStoredModels(
  session: NormalizedSession,
  tokenSeries: readonly NormalizedTokenRecord[]
): string[] {
  const values = new Set<string>();
  for (const rawKey of Object.keys(session.tokensByModel ?? {})) {
    if (rawKey) {
      values.add(rawKey);
    }
    const trimmed = rawKey.trim();
    if (trimmed) {
      values.add(trimmed);
    }
  }
  for (const record of tokenSeries) {
    if (record.model) {
      values.add(record.model);
    }
  }
  return [...values];
}

function placeholders(values: readonly string[], fixedParams: number): string {
  return values
    .map((_value, index) => `$${index + fixedParams + 1}`)
    .join(", ");
}
