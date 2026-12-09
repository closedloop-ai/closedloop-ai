import {
  HIDE_COMPLETED_DOCUMENT_STATUSES,
  HIDE_COMPLETED_ISSUE_STATUSES,
} from "@repo/api/src/types/artifact-hide-completed";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { PRIORITY_VALUES } from "@repo/api/src/types/search-query";
import { ArtifactSubtype, ArtifactType } from "@repo/database";
import { ASSIGNEE_ID, ORGANIZATION_ID } from "./assigned-artifact-tree.ids";

export function sqlText(node: unknown): string {
  if (!node || typeof node !== "object" || !("strings" in node)) {
    return "";
  }
  const { strings, values, separator } = node as {
    strings: string[];
    values: unknown[];
    separator?: string;
  };
  if (typeof separator === "string") {
    return values.map((value) => sqlText(value)).join(separator);
  }
  return strings.map((part, index) => part + sqlText(values[index])).join("");
}

export function typeComparisons(node: unknown): {
  excluded: string[];
  required: string[];
} {
  const artifactTypes = Object.values(ArtifactType) as string[];
  const excluded: string[] = [];
  const required: string[] = [];
  const walk = (current: unknown) => {
    if (!current || typeof current !== "object" || !("strings" in current)) {
      return;
    }
    const { strings, values } = current as {
      strings: string[];
      values: unknown[];
    };
    values.forEach((value, index) => {
      const type =
        typeof value === "string"
          ? value
          : TYPE_LITERAL.exec(sqlText(value))?.[1];
      if (type === undefined || !artifactTypes.includes(type)) {
        walk(value);
        return;
      }
      const before = strings[index].trimEnd();
      if (before.endsWith("a.type <>")) {
        excluded.push(type);
      } else if (before.endsWith("a.type =")) {
        required.push(type);
      }
    });
  };
  walk(node);
  return { excluded, required };
}

export function anchorStatusFilter(node: unknown): string[] | null {
  const fragment = findSqlFragment(node, "AND a.status IN");
  if (fragment === null) {
    return null;
  }
  const vocabulary = new Set<string>([
    ...Object.values(DocumentStatus),
    ...Object.values(IssueStatus),
  ]);
  return flattenSqlValues(fragment).filter(
    (value): value is string =>
      typeof value === "string" && vocabulary.has(value)
  );
}

const PRIORITY_MEMBER_ARM = /a\.priority IN \(/;
const PRIORITY_LITERAL = /'([A-Z_]+)'::"Priority"/g;

export type EmittedPriorityFilter = {
  members: string[];
  includesUnset: boolean;
  combinator: "AND" | "OR" | null;
};

export function anchorPriorityFilter(
  node: unknown
): EmittedPriorityFilter | null {
  const text = sqlText(node);
  const hasMembers = PRIORITY_MEMBER_ARM.test(text);
  const includesUnset = text.includes("a.priority IS NULL");
  if (!(hasMembers || includesUnset)) {
    return null;
  }
  const vocabulary = new Set<string>(PRIORITY_VALUES);
  return {
    members: [...text.matchAll(PRIORITY_LITERAL)]
      .map((match) => match[1])
      .filter((value) => vocabulary.has(value)),
    includesUnset,
    combinator: resolvePriorityCombinator(text, hasMembers && includesUnset),
  };
}

function resolvePriorityCombinator(
  text: string,
  bothArms: boolean
): "AND" | "OR" | null {
  if (!bothArms) {
    return null;
  }
  return text.includes(" OR a.priority IS NULL") ? "OR" : "AND";
}

export function anchorDateWindow(node: unknown): {
  column: "created_at" | "updated_at";
  fromInclusive: boolean;
  toInclusive: boolean;
  from: Date;
  to: Date;
} | null {
  const text = sqlText(node);
  const createdAt = text.includes("a.created_at >=");
  const updatedAt = text.includes("a.updated_at >=");
  if (!(createdAt || updatedAt)) {
    return null;
  }
  const column = createdAt ? "created_at" : "updated_at";
  const dates = flattenSqlValues(node).filter(
    (value): value is Date => value instanceof Date
  );
  return {
    column,
    fromInclusive: text.includes(`a.${column} >=`),
    toInclusive: text.includes(`a.${column} <=`),
    from: dates[0] as Date,
    to: dates[1] as Date,
  };
}

export type EmittedHideCompleted = {
  issue: string[];
  document: string[];
  issueSubtypes: string[];
  negated: boolean;
};

export function anchorHideCompleted(
  node: unknown
): EmittedHideCompleted | null {
  const text = sqlText(node);
  if (!text.includes("a.status IN")) {
    return null;
  }
  const fragment = findSqlFragment(node, "ELSE false");
  if (fragment === null) {
    return null;
  }
  const bound = flattenSqlValues(fragment).filter(
    (value): value is string => typeof value === "string"
  );
  const subtypes = bound.filter((value) => ISSUE_SUBTYPES.has(value));
  const statuses = bound.filter(
    (value) => !(ISSUE_SUBTYPES.has(value) || TYPE_LITERALS.has(value))
  );
  const issueCount = HIDE_COMPLETED_ISSUE_STATUSES.length;
  const documentCount = HIDE_COMPLETED_DOCUMENT_STATUSES.length;
  return {
    issue: subtypes.length === 0 ? [] : statuses.slice(0, issueCount),
    document: statuses.slice(issueCount, issueCount + documentCount),
    issueSubtypes: subtypes,
    negated: sqlText(fragment).includes("AND NOT ("),
  };
}

const ISSUE_SUBTYPES: ReadonlySet<string> = new Set<string>([
  ArtifactSubtype.FEATURE,
  ArtifactSubtype.ISSUE,
]);

const TYPE_LITERALS: ReadonlySet<string> = new Set<string>(
  Object.values(ArtifactType)
);

export function anchorFavoritesPredicate(
  node: unknown
): { userId: string | null; negated: boolean; operator: string } | null {
  const fragment = findSqlFragment(node, "FROM favorite_artifacts");
  if (fragment === null) {
    return null;
  }
  const text = sqlText(fragment);
  return {
    userId: boundUuidsExcludingScope(fragment)[0] ?? null,
    negated: NEGATED_EXISTS.test(text),
    operator: FAVORITES_OPERATOR.exec(text)?.[1] ?? "",
  };
}

export function anchorFavoritesUserId(node: unknown): string | null {
  return anchorFavoritesPredicate(node)?.userId ?? null;
}

export function anchorProjectFilter(node: unknown): string[] | null {
  const text = sqlText(node);
  if (!text.includes("a.project_id IN")) {
    return null;
  }
  const borrowed = new Set([
    ...tagScopedUuids(node),
    ...(anchorFavoritesUserId(node) === null
      ? []
      : [anchorFavoritesUserId(node) as string]),
  ]);
  return boundUuidsExcludingScope(node).filter((value) => !borrowed.has(value));
}

function boundUuidsExcludingScope(node: unknown): string[] {
  return flattenSqlValues(node).filter(
    (value): value is string =>
      typeof value === "string" &&
      UUID_SHAPE.test(value) &&
      value !== ORGANIZATION_ID &&
      value !== ASSIGNEE_ID
  );
}

function tagScopedUuids(node: unknown): string[] {
  const tagFragment = findSqlFragment(node, "FROM tag_artifacts");
  return tagFragment === null ? [] : boundUuidsExcludingScope(tagFragment);
}

function findSqlFragment(node: unknown, marker: string): unknown {
  if (!node || typeof node !== "object" || !("strings" in node)) {
    return null;
  }
  if (!sqlText(node).includes(marker)) {
    return null;
  }
  const { values } = node as { strings: string[]; values: unknown[] };
  for (const value of values) {
    const deeper = findSqlFragment(value, marker);
    if (deeper !== null) {
      return deeper;
    }
  }
  return node;
}

export function anchorTagPredicate(
  node: unknown
): { tagIds: string[]; negated: boolean; membership: string } | null {
  const fragment = findSqlFragment(node, "FROM tag_artifacts");
  if (fragment === null) {
    return null;
  }
  const text = sqlText(fragment);
  return {
    tagIds: boundUuidsExcludingScope(fragment),
    negated: NEGATED_EXISTS.test(text),
    membership: TAG_MEMBERSHIP.exec(text)?.[1] ?? "",
  };
}

export function anchorTagFilter(node: unknown): string[] | null {
  return anchorTagPredicate(node)?.tagIds ?? null;
}

const UUID_SHAPE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function flattenSqlValues(node: unknown): unknown[] {
  if (!node || typeof node !== "object") {
    return [node];
  }
  if (!("values" in node)) {
    return [];
  }
  const { values } = node as { values: unknown[] };
  return values.flatMap((value) =>
    value && typeof value === "object" && "values" in value
      ? flattenSqlValues(value)
      : [value]
  );
}

const TYPE_LITERAL = /^'(\w+)'::"ArtifactType"$/;
const NEGATED_EXISTS = /NOT\s+EXISTS/;
const TAG_MEMBERSHIP = /ta\.tag_id\s+(NOT\s+IN|IN)/;
const FAVORITES_OPERATOR = /fa\.user_id\s*(<>|=)/;
const ANCHOR_ORDER_BY = /ORDER BY a\.created_at (ASC|DESC), a\.id (ASC|DESC)/;

export function anchorLimit(node: unknown): number | null {
  if (!sqlText(node).includes("LIMIT ")) {
    return null;
  }
  const limit = flattenSqlValues(node).find(
    (value): value is number => typeof value === "number"
  );
  return limit ?? null;
}

export function anchorOrderBy(
  node: unknown
): { createdAt: string; id: string } | null {
  const match = ANCHOR_ORDER_BY.exec(sqlText(node));
  if (match === null) {
    return null;
  }
  return { createdAt: match[1], id: match[2] };
}
