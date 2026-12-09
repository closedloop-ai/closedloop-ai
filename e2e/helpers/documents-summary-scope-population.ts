import {
  type Artifact,
  ArtifactSubtype,
  ArtifactType,
} from "@repo/api/src/types/artifact.ts";
import { artifactStatusKey } from "@repo/api/src/types/artifact-status-keys.ts";
import { toDisplayedArtifactStatus } from "@repo/api/src/types/artifact-status-mapping.ts";
import {
  CustomFieldEntityType,
  CustomFieldType,
  type CustomFieldValueDetail,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field.ts";
import {
  type CustomFieldFilter,
  CustomFieldFilterOperator,
} from "@repo/api/src/types/custom-field-list-query.ts";
import {
  type ArtifactStatus,
  DocumentStatus,
  DocumentType,
  type DocumentWithProject,
  documentTypeInputSchema,
  IssueStatus,
  normalizeDocumentType,
  SnapshotSource,
} from "@repo/api/src/types/document.ts";
import {
  type DocumentCostsRequest,
  type DocumentCostsResponse,
  documentCostsRequestSchema,
} from "@repo/api/src/types/document-costs.ts";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry.ts";
import {
  DOCUMENT_SUMMARY_WINDOW_DAYS,
  type DocumentListSummary,
} from "@repo/api/src/types/document-list-summary.ts";
import { customFieldFilterSetSchema } from "@repo/api/src/types/document-metric-scope.ts";
import { ListPageMode } from "@repo/api/src/types/list-page-contract.ts";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  type ListFilterClause,
  ListFilterOperator,
  type ListQueryExpression,
} from "@repo/api/src/types/list-query-expression.ts";
import { parseListQueryExpression } from "@repo/api/src/types/list-query-expression-schema.ts";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields.ts";
import type { Tag } from "@repo/api/src/types/tag.ts";
import { median } from "@repo/api/src/utils/math.ts";
import {
  ATTRIBUTED_SESSION_COST_LABEL,
  ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
} from "@repo/app/shared/lib/session-cost-labels";

export const POPULATION_SIZE = 130;
export const LIST_PAGE_SIZE = 25;

const DAY_MS = 86_400_000;
const NOW_MS = Date.now();
const ORG_ID = "00000000-0000-4000-8000-0000000000a0";
const WINDOW_DAYS = DOCUMENT_SUMMARY_WINDOW_DAYS;

export const OWNER_A_ID = "00000000-0000-4000-8000-00000000000a";
export const OWNER_B_ID = "00000000-0000-4000-8000-00000000000b";
export const OWNER_C_ID = "00000000-0000-4000-8000-00000000000c";
export const TAG_RED_ID = "00000000-0000-4000-8000-0000000000e1";
export const TAG_BLUE_ID = "00000000-0000-4000-8000-0000000000e2";
export const FIELD_ID = "00000000-0000-4000-8000-0000000000f1";

export const OWNER_A_NAME = "Avery Alpha";
export const OWNER_B_NAME = "Blake Bravo";
export const OWNER_C_NAME = "Casey Charlie";
export const TAG_RED_NAME = "scope-red";
export const TAG_BLUE_NAME = "scope-blue";
export const FIELD_NAME = "Review lane";
export const LANE_ALPHA = "Lane Alpha";
export const LANE_BETA = "Lane Beta";

export const OWNERS = [
  { id: OWNER_A_ID, firstName: "Avery", lastName: "Alpha" },
  { id: OWNER_B_ID, firstName: "Blake", lastName: "Bravo" },
  { id: OWNER_C_ID, firstName: "Casey", lastName: "Charlie" },
].map((owner) => ({
  ...owner,
  email: `${owner.firstName.toLowerCase()}@example.com`,
  avatarUrl: null,
}));

const TAGS = {
  [TAG_RED_ID]: { id: TAG_RED_ID, name: TAG_RED_NAME, color: "red" as const },
  [TAG_BLUE_ID]: {
    id: TAG_BLUE_ID,
    name: TAG_BLUE_NAME,
    color: "blue" as const,
  },
};

export const LANE_FIELD: CustomFieldWithOptions = {
  id: FIELD_ID,
  organizationId: ORG_ID,
  name: FIELD_NAME,
  description: null,
  fieldType: CustomFieldType.Text,
  createdById: null,
  createdAt: new Date(NOW_MS),
  updatedAt: new Date(NOW_MS),
  precision: null,
  numberFormat: null,
  currencyCode: null,
  customLabel: null,
  customLabelPosition: null,
  isGlobalToOrg: true,
  entityTypes: [CustomFieldEntityType.Document],
  referenceTargetSources: [],
  showInTable: true,
  isSearchable: true,
  isSortable: true,
  enumOptions: [],
};

type StoredDocument = {
  document: DocumentWithProject;
  favorite: boolean;
  lane: string;
  cost: number;
  produced: boolean;
};

type PopulationProfile = {
  type: DocumentType;
  subtype: ArtifactSubtype;
  status: ArtifactStatus;
  titleNoun: string;
  slugPrefix: string;

  listWindowDays: number | undefined;
};

const DOCUMENTS_PROFILE: PopulationProfile = {
  type: DocumentType.Doc,
  subtype: ArtifactSubtype.Doc,
  status: DocumentStatus.Draft,
  titleNoun: "document",
  slugPrefix: "scope-population",

  listWindowDays: 30,
};

const ISSUES_PROFILE: PopulationProfile = {
  type: DocumentType.Feature,
  subtype: ArtifactSubtype.Feature,
  status: IssueStatus.Backlog,
  titleNoun: "issue",
  slugPrefix: "scope-population-issue",

  listWindowDays: undefined,
};

function buildPopulation(profile: PopulationProfile): StoredDocument[] {
  return Array.from({ length: POPULATION_SIZE }, (_unused, index) => {
    const owner = [...OWNERS, null][index % 4] ?? null;
    const lane = index % 7 === 0 ? LANE_BETA : LANE_ALPHA;

    const ageDays = index % 3 === 0 ? 15 + (index % 11) : 1 + (index % 5);
    const updatedAt = new Date(NOW_MS - ageDays * DAY_MS);
    const id = `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
    const customField: CustomFieldValueDetail = {
      id: `00000000-0000-4000-8000-${String(index + 1000).padStart(12, "0")}`,
      customFieldId: FIELD_ID,
      entityId: id,
      name: FIELD_NAME,
      fieldType: CustomFieldType.Text,
      displayValue: lane,
      showInTable: true,
      textValue: lane,
      numberValue: null,
      dateValue: null,
      enumValue: null,
      multiEnumValues: [],
      peopleValues: [],
      referenceValues: [],
    };
    return {
      document: {
        id,
        organizationId: ORG_ID,
        projectId: null,
        project: null,
        type: profile.type,
        title: `Scope population ${profile.titleNoun} ${String(index + 1).padStart(3, "0")}`,
        slug: `${profile.slugPrefix}-${index + 1}`,
        fileName: null,
        status: profile.status,
        priority: null,
        latestVersion: 1,
        createdById: OWNER_A_ID,
        assigneeId: owner?.id ?? null,
        assignee: owner,
        approverId: null,
        approver: null,
        repositorySnapshot: { repositories: [], source: SnapshotSource.None },
        templateForType: null,
        sortOrder: null,
        createdAt: updatedAt,
        updatedAt,
        tags: [index % 3 === 0 ? TAGS[TAG_BLUE_ID] : TAGS[TAG_RED_ID]],
        customFields: [customField],
      },
      favorite: index % 5 !== 0,
      lane,
      cost: (index % 11) + index / 100,
      produced: index % 2 === 0,
    };
  });
}

/**
 * The five cards' labels.
 * `documents-summary-scope-population.unit.spec.ts` pins the first three to
 * `DOCUMENTS_SUMMARY_CARD_LABELS`. The two session cost cards read the
 * ISS-14615 and ISS-14621 shared labels.
 */
export const CARD_LABELS = {
  documents: "Documents",
  updatedThisWeek: "Updated this week",
  producedBySessions: "Produced by sessions",
  totalCost: ATTRIBUTED_SESSION_COST_LABEL,
  perArtifactCost: ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
} as const;

/**
 * The Issues list's five cards (`ISSUES_PROTOTYPE_METRICS`): its own count
 * label, then the four Documents cards it reuses.
 */
export const ISSUES_CARD_LABELS = {
  issues: "Issues",
  updatedThisWeek: CARD_LABELS.updatedThisWeek,
  producedBySessions: CARD_LABELS.producedBySessions,
  totalCost: CARD_LABELS.totalCost,
  perArtifactCost: CARD_LABELS.perArtifactCost,
} as const;

export const ScopeFacet = {
  Tags: "tags",
  Favorites: "favorites",
  Owners: "owners",
  CustomField: "customField",
} as const;
export type ScopeFacet = (typeof ScopeFacet)[keyof typeof ScopeFacet];

export const CARD_COST_TEXT = {
  all: { total: "$724.85" },
  [ScopeFacet.Tags]: { total: "$248.38" },
  [ScopeFacet.Favorites]: { total: "$579.60" },
  [ScopeFacet.Owners]: { total: "$372.57" },
  [ScopeFacet.CustomField]: { total: "$615.88" },
} as const;

export type CardCostText = { total: string };

export type PopulationScope = {
  artifactIds?: string[];
  assigneeId?: string;

  projectId?: string;
  assigneeIds?: string[];
  customFieldFilters?: CustomFieldFilter[];
  favoritesOnly?: boolean;
  includeUnassigned?: boolean;
  recencyDays?: number;
  search?: string;
  tagIds?: string[];
  types?: DocumentType[];
  listQuery?: ListQueryExpression;
};

export function scopeFromQuery(url: URL): PopulationScope {
  const params = url.searchParams;
  const list = (key: string) => {
    const values = params.getAll(key);
    return values.length > 0 ? values : undefined;
  };
  const custom = params.get("customFieldFilters");
  const recency = params.get("recencyDays");
  const rawExpression = params.get(LIST_QUERY_EXPRESSION_PARAM);
  const parsedExpression = rawExpression
    ? parseListQueryExpression(rawExpression)
    : undefined;
  if (parsedExpression && !parsedExpression.ok) {
    throw new Error("Invalid metric fixture expression");
  }
  return {
    artifactIds: params.has("artifactIds")
      ? params.getAll("artifactIds").filter(Boolean)
      : undefined,
    assigneeId: params.get("assigneeId") ?? undefined,
    assigneeIds: list("assigneeIds"),
    customFieldFilters: custom
      ? customFieldFilterSetSchema.parse(JSON.parse(custom))
      : undefined,
    favoritesOnly: params.get("favoritesOnly") === "true" || undefined,
    includeUnassigned: params.get("includeUnassigned") === "true" || undefined,
    recencyDays: recency === null ? undefined : Number(recency),
    search: params.get("search") ?? undefined,
    tagIds: list("tagIds"),
    types: list("types")?.map((type) =>
      normalizeDocumentType(documentTypeInputSchema.parse(type))
    ),
    ...(parsedExpression ? { listQuery: parsedExpression.expression } : {}),
  };
}

function matchesScope(row: StoredDocument, scope: PopulationScope): boolean {
  const { document } = row;
  const hasOwnerScope =
    scope.assigneeIds !== undefined || scope.includeUnassigned === true;
  const ownerMatches =
    (scope.assigneeIds?.includes(document.assigneeId ?? "") ?? false) ||
    (scope.includeUnassigned === true && document.assigneeId === null);
  return (
    (scope.artifactIds === undefined ||
      scope.artifactIds.includes(document.id)) &&
    (scope.projectId === undefined || document.projectId === scope.projectId) &&
    (scope.types === undefined || scope.types.includes(document.type)) &&
    (scope.search === undefined ||
      document.title.toLowerCase().includes(scope.search.toLowerCase())) &&
    (scope.recencyDays === undefined ||
      NOW_MS - new Date(document.updatedAt).getTime() <=
        scope.recencyDays * DAY_MS) &&
    (scope.assigneeId === undefined ||
      document.assigneeId === scope.assigneeId) &&
    (!hasOwnerScope || ownerMatches) &&
    (scope.tagIds === undefined ||
      (document.tags ?? []).some((tag) => scope.tagIds?.includes(tag.id))) &&
    (scope.favoritesOnly !== true || row.favorite) &&
    (scope.customFieldFilters ?? []).every(
      (filter) =>
        filter.fieldId === FIELD_ID &&
        filter.operator === CustomFieldFilterOperator.IsAnyOf &&
        (filter.values ?? []).includes(row.lane)
    ) &&
    (scope.listQuery?.filters ?? []).every((filter) =>
      matchesListFilter(row, filter)
    )
  );
}

export function parseCostsRequest(raw: unknown): DocumentCostsRequest {
  return documentCostsRequestSchema.parse(raw);
}

/** The card values over a facet's FULL population, as numbers. */
export type ExpectedCards = {
  count: number;
  producedBySessions: number;
  updatedThisWeek: number;
  totalCost: number;
  medianCost: number;
};

export type ScopePopulation = {
  documents: DocumentWithProject[];

  favoriteIds: string[];

  favoriteArtifact: (id: string) => Artifact;

  answerList: (url: URL) => DocumentWithProject[];

  answerSummary: (url: URL) => DocumentListSummary;

  answerCosts: (request: DocumentCostsRequest) => DocumentCostsResponse;

  expectedCards: (scope: PopulationScope) => ExpectedCards;
};

function scopePopulation(profile: PopulationProfile): ScopePopulation {
  const population = buildPopulation(profile);
  const documents = population.map((row) => row.document);
  const matching = (scope: PopulationScope) =>
    population.filter((row) => matchesScope(row, scope));
  return {
    documents,
    favoriteIds: population
      .filter((row) => row.favorite)
      .map((row) => row.document.id),
    favoriteArtifact: (id) => {
      const document = documents.find((candidate) => candidate.id === id);
      if (!document) {
        throw new Error(`No population document ${id}`);
      }
      return {
        id,
        organizationId: document.organizationId,
        projectId: null,
        type: ArtifactType.Document,
        subtype: profile.subtype,
        name: document.title,
        slug: document.slug,
        status: document.status,
        priority: null,
        assigneeId: document.assigneeId,
        assignee: document.assignee,
        dueDate: null,
        externalUrl: null,
        sortOrder: null,
        createdAt: document.createdAt,
        createdById: document.createdById,
        updatedAt: document.updatedAt,
      };
    },
    answerList: (url) => {
      const { types, search, recencyDays } = scopeFromQuery(url);
      const filters = listExpressionFilters(url);
      return matching({ types, search, recencyDays })
        .filter((row) =>
          filters.every((filter) => matchesListFilter(row, filter))
        )
        .map((row) => row.document);
    },
    answerSummary: (url) => {
      const scope = scopeFromQuery(url);
      const rows = matching(scope);
      return {
        ...(scope.artifactIds
          ? { appliedArtifactIds: rows.map((row) => row.document.id) }
          : {}),
        ...(scope.types ? { appliedTypes: scope.types } : {}),
        total: rows.length,
        producedByAgentSessions: rows.filter((row) => row.produced).length,
        updatedInWindow: rows.filter(isUpdatedInWindow).length,
        neverEdited: rows.length,
        windowDays: WINDOW_DAYS,
      };
    },
    answerCosts: (request) => {
      const scope: PopulationScope = request.scope ?? {};
      const rows = matching({
        ...scope,
        artifactIds:
          scope.artifactIds ??
          (request.scope ? undefined : request.artifactIds),
      });
      const costs = rows.map((row) => row.cost);
      const totals =
        rows.length > 0
          ? {
              totalEstimatedCost: sum(costs),
              medianEstimatedCost: median(costs) ?? undefined,
            }
          : {};

      if (request.scope && request.scope.artifactIds === undefined) {
        return { artifacts: [], ...totals };
      }
      return {
        artifacts: rows.map((row) => ({
          artifactId: row.document.id,
          totalEstimatedCost: row.cost,
        })),
        ...totals,
        sessionCosts: [],
      };
    },
    expectedCards: (scope) => {
      const rows = matching({ ...scope, recencyDays: profile.listWindowDays });
      const costs = rows.map((row) => row.cost);
      return {
        count: rows.length,
        producedBySessions: rows.filter((row) => row.produced).length,
        updatedThisWeek: rows.filter(isUpdatedInWindow).length,
        totalCost: sum(costs),
        medianCost: median(costs) ?? 0,
      };
    },
  };
}

const DOCUMENTS_SCOPE_POPULATION = scopePopulation(DOCUMENTS_PROFILE);

export const ISSUES_SCOPE_POPULATION = scopePopulation(ISSUES_PROFILE);

export const POPULATION_DOCUMENTS = DOCUMENTS_SCOPE_POPULATION.documents;

export const FAVORITE_IDS = DOCUMENTS_SCOPE_POPULATION.favoriteIds;

export function favoriteArtifact(id: string): Artifact {
  return DOCUMENTS_SCOPE_POPULATION.favoriteArtifact(id);
}

export function answerList(url: URL): DocumentWithProject[] {
  return DOCUMENTS_SCOPE_POPULATION.answerList(url);
}

export function answerSummary(url: URL): DocumentListSummary {
  return DOCUMENTS_SCOPE_POPULATION.answerSummary(url);
}

export function answerCosts(
  request: DocumentCostsRequest
): DocumentCostsResponse {
  return DOCUMENTS_SCOPE_POPULATION.answerCosts(request);
}

/** The card values over a facet's FULL population, as numbers. */
export function expectedCards(scope: PopulationScope): ExpectedCards {
  return DOCUMENTS_SCOPE_POPULATION.expectedCards(scope);
}

export const FACET_SCOPES: Record<ScopeFacet, PopulationScope> = {
  [ScopeFacet.Tags]: { tagIds: [TAG_BLUE_ID] },
  [ScopeFacet.Favorites]: { favoritesOnly: true },
  [ScopeFacet.Owners]: { assigneeIds: [OWNER_A_ID, OWNER_B_ID] },
  [ScopeFacet.CustomField]: {
    customFieldFilters: [
      {
        fieldId: FIELD_ID,
        operator: CustomFieldFilterOperator.IsAnyOf,
        values: [LANE_ALPHA],
      },
    ],
  },
};

function isUpdatedInWindow(row: StoredDocument): boolean {
  return (
    NOW_MS - new Date(row.document.updatedAt).getTime() <= WINDOW_DAYS * DAY_MS
  );
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function listExpressionFilters(url: URL): ListFilterClause[] {
  const raw = url.searchParams.get(LIST_QUERY_EXPRESSION_PARAM);
  if (raw === null) {
    if (url.searchParams.get("pageMode") === ListPageMode.Keyset) {
      throw new Error("Missing keyset fixture expression");
    }
    return [];
  }
  const parsed = parseListQueryExpression(raw);
  if (!parsed.ok) {
    throw new Error("Invalid keyset fixture expression");
  }
  return parsed.expression.filters ?? [];
}

function matchesListFilter(
  row: StoredDocument,
  filter: ListFilterClause
): boolean {
  const { document } = row;
  if (
    filter.field === DocumentListField.Tags &&
    filter.operator === ListFilterOperator.IsAnyOf
  ) {
    return (document.tags ?? []).some((tag) => filter.values.includes(tag.id));
  }
  if (
    filter.field === DocumentListField.Favorites &&
    filter.operator === ListFilterOperator.IsNotEmpty
  ) {
    return row.favorite;
  }
  if (
    filter.field === DocumentListField.Owner &&
    filter.operator === ListFilterOperator.IsAnyOf
  ) {
    return (
      filter.values.includes(document.assigneeId ?? "") ||
      (filter.includeEmpty === true && document.assigneeId === null)
    );
  }
  if (
    filter.field === DocumentListField.StatusKey &&
    filter.operator === ListFilterOperator.IsAnyOf
  ) {
    return filter.values.includes(
      artifactStatusKey(
        toDisplayedArtifactStatus(document.type, document.status)
      )
    );
  }
  if (
    filter.field === `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_ID}` &&
    filter.operator === ListFilterOperator.IsAnyOf
  ) {
    return (
      filter.values.includes(row.lane) ||
      (filter.includeEmpty === true && row.lane === "")
    );
  }
  if (
    filter.field === DocumentListField.Updated &&
    filter.operator === ListFilterOperator.IsBetween
  ) {
    return matchesUpdatedRange(document, filter);
  }
  throw new Error(
    `Unsupported keyset fixture filter ${filter.field}:${filter.operator}`
  );
}

function matchesUpdatedRange(
  document: DocumentWithProject,
  filter: Extract<
    ListFilterClause,
    { operator: typeof ListFilterOperator.IsBetween }
  >
): boolean {
  const updatedAt = new Date(document.updatedAt).getTime();
  const min =
    filter.min === undefined
      ? Number.NEGATIVE_INFINITY
      : Date.parse(String(filter.min));
  const max =
    filter.max === undefined
      ? Number.POSITIVE_INFINITY
      : Date.parse(String(filter.max));
  if (Number.isNaN(min) || Number.isNaN(max)) {
    throw new Error("Invalid keyset fixture date bound");
  }
  return updatedAt >= min && updatedAt <= max;
}

export const TAG_ROSTER: Tag[] = Object.values(TAGS).map((tag) => ({
  ...tag,
  organizationId: ORG_ID,
  createdById: OWNER_A_ID,
  createdAt: new Date(NOW_MS),
  updatedAt: new Date(NOW_MS),
}));

/**
 * ISS-14621's ratio over the same population: the attributed total divided by
 * the matching count, computed from the fixture numbers rather than app code.
 */
export function perArtifactCostText(expected: ExpectedCards): string {
  return `$${(expected.totalCost / expected.count).toFixed(2)}`;
}
