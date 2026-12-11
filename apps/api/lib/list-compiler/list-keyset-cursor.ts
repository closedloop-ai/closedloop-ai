import { createHash } from "node:crypto";
import { stableStringify } from "@closedloop-ai/loops-api/stable-stringify";
import {
  LIST_PAGE_CURSOR_MAX_LENGTH,
  ListPageRefusal,
} from "@repo/api/src/types/list-page-contract";
import {
  type ListFilterClause,
  ListFilterOperator,
  type ListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { z } from "zod";
import { isUuid } from "@/lib/is-uuid";
import { ListSqlType } from "./list-definition";
import { isPgInstantMs, isPgInstantText } from "./list-instant";
import { keyAliasName, type ListCursorValue } from "./list-order-sql";

export const LIST_CURSOR_VERSION = 1;

export type ListCursorPayload = {
  v: typeof LIST_CURSOR_VERSION;
  q: string;
  k: ListCursorValue[];
  t: number;
  s?: number[];
};

export type ListQueryIdentityInput = {
  listId: string;
  scope: Readonly<Record<string, unknown>>;
  expression: ListQueryExpression;
  search: string | undefined;
  groupBy: string | undefined;
  groupKey: string | undefined;
  secondaryGroupBy?: string;
  secondaryGroupKey?: string;
};

export type ListCursorRead =
  | { ok: true; keys: unknown[]; spilled: number[]; traversalMs: number }
  | { ok: false; code: ListPageRefusal };

export type ListCursorKeySpec = { type: ListSqlType; nullable: boolean };

export function encodeListCursor(payload: ListCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function listQueryIdentity(input: ListQueryIdentityInput): string {
  const filters = [...(input.expression.filters ?? [])]
    .map(canonicalClause)
    .sort((left, right) => compareCodeUnit(left.field, right.field));
  return createHash("sha256")
    .update(
      stableStringify({
        listId: input.listId,
        scope: input.scope,
        filters,
        sorts: input.expression.sorts ?? [],
        search: input.search ?? null,
        groupBy: input.groupBy ?? null,
        groupKey: input.groupKey ?? null,
        ...(input.secondaryGroupBy === undefined
          ? {}
          : { secondaryGroupBy: input.secondaryGroupBy }),
        ...(input.secondaryGroupKey === undefined
          ? {}
          : { secondaryGroupKey: input.secondaryGroupKey }),
      })
    )
    .digest("hex");
}

export function readListCursor(raw: string, identity: string): ListCursorRead {
  const parsed = cursorEnvelopeSchema.safeParse(decodeJson(raw));
  if (!parsed.success) {
    return { ok: false, code: ListPageRefusal.CursorMalformed };
  }
  if (parsed.data.v !== LIST_CURSOR_VERSION) {
    return { ok: false, code: ListPageRefusal.CursorVersionUnsupported };
  }
  if (parsed.data.q !== identity) {
    return { ok: false, code: ListPageRefusal.CursorQueryMismatch };
  }
  return {
    ok: true,
    keys: parsed.data.k,
    spilled: parsed.data.s ?? [],
    traversalMs: parsed.data.t,
  };
}

export function checkListCursorKeys(
  keys: readonly unknown[],
  specs: readonly ListCursorKeySpec[],
  spilled: readonly number[] = []
): ListCursorValue[] | null {
  if (keys.length !== specs.length || !isSpillable(spilled, specs)) {
    return null;
  }
  const digests = new Set(spilled);
  const checked: ListCursorValue[] = [];
  for (const [index, spec] of specs.entries()) {
    const value = keys[index];
    if (digests.has(index)) {
      if (typeof value !== "string" || !DIGEST_PATTERN.test(value)) {
        return null;
      }
      checked.push(value);
      continue;
    }
    if (value === null) {
      if (!spec.nullable) {
        return null;
      }
      checked.push(null);
      continue;
    }
    if (!KEY_VALUE_CHECK[spec.type](value)) {
      return null;
    }
    checked.push(value);
  }
  return checked;
}

export function listCursorValueOf(value: unknown): ListCursorValue {
  if (value === null || typeof value === "string") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  throw new TypeError(
    `list cursor: a key column produced an unencodable ${typeof value}`
  );
}

const PG_INT_MAX = 2_147_483_647;

const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const DIGEST_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const DIGEST_LENGTH = 43;

const KEY_VALUE_CHECK: Readonly<
  Record<ListSqlType, (value: unknown) => value is string | number>
> = {
  [ListSqlType.Text]: (value): value is string => typeof value === "string",
  [ListSqlType.Int]: (value): value is number =>
    typeof value === "number" &&
    Number.isInteger(value) &&
    Math.abs(value) <= PG_INT_MAX,
  [ListSqlType.Float]: (value): value is number =>
    typeof value === "number" && Number.isFinite(value),
  [ListSqlType.Timestamp]: isIssuedTimestamp,
  [ListSqlType.Uuid]: (value): value is string =>
    typeof value === "string" && isUuid(value),
};

const cursorEnvelopeSchema = z
  .object({
    v: z.number().int(),
    q: z.string(),
    k: z.array(z.union([z.string(), z.number(), z.null()])),
    t: z
      .number()
      .int()
      .refine((t) => t >= 0 && isPgInstantMs(t)),
    s: z.array(z.number().int().nonnegative()).optional(),
  })
  .strict();

function decodeJson(raw: string): unknown {
  try {
    return JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
}

function canonicalClause(clause: ListFilterClause): ListFilterClause {
  if (clause.operator === ListFilterOperator.IsAnyOf) {
    return {
      ...clause,
      values: [...clause.values].sort((left, right) =>
        compareCodeUnit(String(left), String(right))
      ),
    };
  }
  return clause;
}

function compareCodeUnit(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function isIssuedTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    ISO_INSTANT_PATTERN.test(value) &&
    isPgInstantText(value)
  );
}

export function issueListCursor(
  payload: Omit<ListCursorPayload, "s">,
  specs: readonly ListCursorKeySpec[]
): string {
  const k = [...payload.k];
  const spilled: number[] = [];
  const encode = () =>
    encodeListCursor(
      spilled.length === 0
        ? { ...payload, k }
        : { ...payload, k, s: [...spilled].sort((a, b) => a - b) }
    );
  let cursor = encode();
  for (const index of spillOrder(k, specs)) {
    if (cursor.length <= LIST_PAGE_CURSOR_MAX_LENGTH) {
      break;
    }
    k[index] = listCursorDigest(String(k[index]));
    spilled.push(index);
    cursor = encode();
  }
  if (cursor.length > LIST_PAGE_CURSOR_MAX_LENGTH) {
    throw new Error(
      `list cursor: ${k.length} keys exceed ${LIST_PAGE_CURSOR_MAX_LENGTH} characters with every text value spilled`
    );
  }
  return cursor;
}

export function resolveSpilledKeys(
  after: readonly ListCursorValue[],
  spilled: readonly number[],
  anchor: Readonly<Record<string, unknown>> | undefined
): ListCursorValue[] | null {
  if (anchor === undefined) {
    return null;
  }
  const resolved = [...after];
  for (const index of spilled) {
    const value = anchor[keyAliasName(index)];
    if (typeof value !== "string" || listCursorDigest(value) !== after[index]) {
      return null;
    }
    resolved[index] = value;
  }
  return resolved;
}

function listCursorDigest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("base64url");
}

function spillOrder(
  k: readonly ListCursorValue[],
  specs: readonly ListCursorKeySpec[]
): number[] {
  const width = (index: number) =>
    Buffer.byteLength(JSON.stringify(k[index]), "utf8");
  return specs
    .slice(0, -1)
    .flatMap((spec, index) =>
      spec.type === ListSqlType.Text &&
      typeof k[index] === "string" &&
      width(index) > DIGEST_JSON_BYTES
        ? [index]
        : []
    )
    .sort((left, right) => width(right) - width(left) || left - right);
}

function isSpillable(
  spilled: readonly number[],
  specs: readonly ListCursorKeySpec[]
): boolean {
  return (
    new Set(spilled).size === spilled.length &&
    spilled.every(
      (index) =>
        index < specs.length - 1 && specs[index]?.type === ListSqlType.Text
    )
  );
}

const DIGEST_JSON_BYTES = DIGEST_LENGTH + 2;
