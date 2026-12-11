import { ARTIFACT_SLUG_PREFIXES } from "@repo/api/src/types/artifact-slug-prefixes";
import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { toArtifactStatusFromDocument } from "@repo/api/src/types/artifact-status-mapping";
import { Priority } from "@repo/api/src/types/common";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import {
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import { SlugPrefix } from "@repo/api/src/types/slug-prefix";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { STORY_PEOPLE } from "@repo/app/shared/storybook/story-people";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { z } from "zod";
import { measuredCosts } from "./artifact-costs-fixtures";
import { createFixtureInstant, minutesAgo } from "./fixture-clock";
import { keysetStoryPage, keysetStoryPageInfo } from "./keyset-story-page";
import { liveAppShellRoutes } from "./live-app-fixtures";
import {
  dana,
  noFavoritesRoute,
  orgAndStoryPeopleRoute,
  storyMember,
} from "./org-people-fixtures";

// The live Documents index (`apps/app/.../documents/page.tsx`) reads the
// org's DOC artifacts (`GET /documents?type=DOC`)
// and the workspace's people for the assignee column (`GET /users`).

const fixtureInstant = createFixtureInstant("2026-10-06T00:00:00.000Z");

function doc(
  index: number,
  title: string,
  status: DocumentWithProject["status"],
  assignee: DocumentWithProject["assignee"],
  priority: Priority | null,
  updatedAt: Date,
  type: DocumentsIndexType = DocumentType.Doc
): DocumentWithProject {
  return createMockDocument({
    assignee,
    assigneeId: assignee?.id ?? null,
    createdAt: new Date("2026-08-04T09:00:00.000Z"),
    createdById: dana.id,
    id: `doc-${index}`,
    organizationId: "org_test",
    priority,
    slug: `${ARTIFACT_SLUG_PREFIXES[type] ?? SlugPrefix.Doc}-${100 + index}`,
    sortOrder: index,
    status,
    title,
    type,
    updatedAt,
  });
}

function authored(instant: string): Date {
  return new Date(fixtureInstant(instant));
}

/**
 * ISS-14524: the types the Documents index reads (`DOCUMENTS_INDEX_TYPES`:
 * PRDs, implementation plans and docs; never issues or templates), fictional
 * people with illustrated or initials avatars, every priority and none,
 * one unassigned, updated minutes to days ago (inside the list's 7-day
 * window), and titles long enough to wrap on a board card.
 */
export const documentsListFixture: DocumentWithProject[] = [
  doc(
    1,
    "Engineering onboarding guide",
    DocumentStatus.Approved,
    dana,
    Priority.High,
    authored("2026-10-06T08:40:00.000Z")
  ),
  doc(
    2,
    "Incident response runbook",
    DocumentStatus.InReview,
    storyMember(STORY_PEOPLE.tomas),
    Priority.Urgent,
    minutesAgo(180)
  ),
  doc(
    3,
    "Q4 platform roadmap notes",
    DocumentStatus.Draft,
    storyMember(STORY_PEOPLE.daveth),
    Priority.Medium,
    authored("2026-10-04T11:20:00.000Z")
  ),
  doc(
    4,
    "Design review checklist",
    DocumentStatus.Approved,
    storyMember(STORY_PEOPLE.elena),
    Priority.Low,
    authored("2026-10-02T14:45:00.000Z")
  ),
  doc(
    5,
    "Agent session cost glossary",
    DocumentStatus.ChangesRequested,
    storyMember(STORY_PEOPLE.samuel),
    null,
    authored("2026-10-01T10:10:00.000Z")
  ),
  doc(
    6,
    "Release train calendar",
    DocumentStatus.Draft,
    null,
    null,
    authored("2026-10-01T09:30:00.000Z")
  ),
  doc(
    7,
    "Board cards: one bottom row for avatar, date and priority",
    DocumentStatus.InReview,
    storyMember(STORY_PEOPLE.elena),
    Priority.High,
    minutesAgo(12),
    DocumentType.Prd
  ),
  doc(
    8,
    "Storybook release rules: implementation plan for level-based version bumps",
    DocumentStatus.Approved,
    storyMember(STORY_PEOPLE.grace),
    Priority.Medium,
    authored("2026-10-06T15:00:00.000Z"),
    DocumentType.ImplementationPlan
  ),
  doc(
    9,
    "Desktop sync: how the relay replays a session after the laptop sleeps through a token refresh",
    DocumentStatus.Draft,
    storyMember(STORY_PEOPLE.priya),
    Priority.Medium,
    minutesAgo(300)
  ),
  doc(
    10,
    "Merge queue runbook",
    DocumentStatus.InReview,
    storyMember(STORY_PEOPLE.amara),
    Priority.Low,
    authored("2026-10-05T11:00:00.000Z")
  ),
  doc(
    11,
    "Datadog monitor ownership and downtime windows",
    DocumentStatus.Draft,
    storyMember(STORY_PEOPLE.leila),
    null,
    authored("2026-10-03T16:30:00.000Z")
  ),
  doc(
    12,
    "Customer-hosted runners: security model and credential rotation",
    DocumentStatus.ChangesRequested,
    storyMember(STORY_PEOPLE.kai),
    Priority.Urgent,
    authored("2026-10-02T09:00:00.000Z"),
    DocumentType.Prd
  ),
];

/** The reads the live Documents index makes, answered with `documents`. */
export function documentsListRoutes(
  documents: DocumentWithProject[] = documentsListFixture
): FixtureRoute[] {
  let currentDocuments = documents.map((document) => ({ ...document }));
  return [
    ...liveAppShellRoutes,
    orgAndStoryPeopleRoute,
    noFavoritesRoute,
    {
      method: "GET",
      path: "/documents",
      respond: ({ searchParams }) =>
        documentsFixtureRead(currentDocuments, searchParams),
    },
    {
      method: "PUT",
      path: "/documents/*",
      respond: ({ body, pathname }) => {
        const parsed = statusWriteSchema.safeParse(body);
        if (!parsed.success) {
          return {};
        }
        const id = pathname.slice("/documents/".length);
        const document = currentDocuments.find((item) => item.id === id);
        if (!document) {
          return {};
        }
        const updated = { ...document, status: parsed.data.status };
        currentDocuments = currentDocuments.map((item) =>
          item.id === id ? updated : item
        );
        return updated;
      },
    },
    {
      method: "GET",
      path: "/documents/summary",
      respond: () => ({
        total: currentDocuments.length,
        producedByAgentSessions: 0,
        updatedInWindow: 0,
        neverEdited: 0,
        windowDays: 7,
      }),
    },
    {
      method: "POST",
      path: "/documents/costs",
      respond: () => measuredCosts(currentDocuments.length),
    },
    {
      method: "POST",
      path: "/artifacts/related-sessions",
      respond: () => ({ results: {} }),
    },
  ];
}

export const documentsListApiRoutes = documentsListRoutes();

const statusWriteSchema = z.object({ status: z.enum(DocumentStatus) });

const pagedBaseDocument = documentsListFixture[0];
if (!pagedBaseDocument) {
  throw new Error("The Documents fixture needs a first row");
}

/** The live paged stories keep real Documents rows on screen during a held continuation. */
export const documentsPagedListFixture: DocumentWithProject[] = Array.from(
  { length: 130 },
  (_unused, index) => ({
    ...pagedBaseDocument,
    id: `paged-document-${index + 1}`,
    slug: `DOC-${index + 101}`,
    sortOrder: index,
    status: DocumentStatus.Draft,
    title: `${pagedBaseDocument.title} ${index + 1}`,
  })
);

export type DocumentsPagedRefetchController = {
  routes: FixtureRoute[];
  holdNextFirstPage: (groupKey: string | null) => Promise<void>;
};

/** Hold one flat or grouped first-page replay after its retained rows mount. */
export function documentsPagedRefetchRoutes(): DocumentsPagedRefetchController {
  let heldGroupKey: string | null | undefined;
  let markRefetchStarted: (() => void) | undefined;
  return {
    routes: documentsPagedRoutes(
      (searchParams) => {
        const groupKey = searchParams.get("groupKey");
        if (heldGroupKey === undefined || groupKey !== heldGroupKey) {
          return false;
        }
        heldGroupKey = undefined;
        markRefetchStarted?.();
        markRefetchStarted = undefined;
        return true;
      },
      false,
      false
    ),
    holdNextFirstPage: (groupKey) => {
      heldGroupKey = groupKey;
      return new Promise<void>((resolve) => {
        markRefetchStarted = resolve;
      });
    },
  };
}

/**
 * The live Documents reads, whose documents read starts failing once
 * `failReads` is called: a refresh over loaded rows then fails, and the list
 * keeps them under its stale notice (PRD-695 AC3).
 */
export type DocumentsStaleController = {
  routes: FixtureRoute[];
  failReads: () => void;
  /** Back to answering 200, so a revisited story starts from a good read. */
  reset: () => void;
};

export function documentsStaleRoutes(): DocumentsStaleController {
  let failing = false;
  const read: FixtureRoute = {
    method: "GET",
    path: "/documents",
    respond: ({ searchParams }) =>
      documentsFixtureRead(documentsListFixture, searchParams),
    // Read per request, so the same route answers 200 and then 500.
    get status() {
      return failing ? 500 : undefined;
    },
  };
  return {
    routes: [read, ...documentsListRoutes()],
    failReads: () => {
      failing = true;
    },
    reset: () => {
      failing = false;
    },
  };
}

/** Route the real Documents keyset read, answering every next page at once. */
export function documentsPagedScrollRoutes(): FixtureRoute[] {
  return documentsPagedRoutes(() => false, false, true);
}

/** Route the real Documents keyset read while keeping its next page pending. */
export function documentsPagedAppendingRoutes(): FixtureRoute[] {
  return documentsPagedRoutes(() => false, true, true);
}

function documentsPagedRoutes(
  holdFirstPage: (searchParams: URLSearchParams) => boolean,
  holdNextPage: boolean,
  advertiseMore: boolean
): FixtureRoute[] {
  return [
    {
      method: "GET",
      path: "/documents",
      respond: ({ searchParams }) => {
        if (searchParams.get("pageMode") !== ListPageMode.Keyset) {
          return documentsPagedListFixture;
        }
        const pageInfo = keysetStoryPageInfo(
          DOCUMENTS_KEYSET_STORY_LIST,
          searchParams,
          DOCUMENTS_KEYSET_STORY_NOW
        );
        const availableFixtureRows = storyAvailableRows(
          documentsPagedListFixture,
          advertiseMore,
          pageInfo.limit
        );
        if (searchParams.get("view") === ListPageView.Groups) {
          return {
            groups: [
              {
                key: ARTIFACT_STATUS_ROOT.InProgress,
                count: availableFixtureRows.length,
              },
              { key: ARTIFACT_STATUS_ROOT.Done, count: 0 },
            ],
            total: availableFixtureRows.length,
            pageInfo,
          };
        }
        if (
          shouldHoldPagedStoryRequest(searchParams, holdNextPage, holdFirstPage)
        ) {
          return new Promise<never>(() => undefined);
        }
        const rows =
          searchParams.has("groupKey") &&
          searchParams.get("groupKey") !== ARTIFACT_STATUS_ROOT.InProgress
            ? []
            : availableFixtureRows;
        return keysetStoryPage(
          DOCUMENTS_KEYSET_STORY_LIST,
          rows,
          searchParams,
          pageInfo
        );
      },
    },
    ...documentsListRoutes(documentsPagedListFixture),
  ];
}

function storyAvailableRows<Row>(
  rows: readonly Row[],
  advertiseMore: boolean,
  limit: number
): readonly Row[] {
  return advertiseMore ? rows : rows.slice(0, limit);
}

function shouldHoldPagedStoryRequest(
  searchParams: URLSearchParams,
  holdNextPage: boolean,
  holdFirstPage: (searchParams: URLSearchParams) => boolean
): boolean {
  return (
    (searchParams.has("cursor") && holdNextPage) || holdFirstPage(searchParams)
  );
}

/** Answer the shipped keyset contract, including the board's status cells. */
function documentsFixtureRead(
  documents: DocumentWithProject[],
  searchParams: URLSearchParams
): unknown {
  if (searchParams.get("pageMode") !== ListPageMode.Keyset) {
    return documents;
  }
  const pageInfo = keysetStoryPageInfo(
    DOCUMENTS_KEYSET_STORY_LIST,
    searchParams,
    DOCUMENTS_KEYSET_STORY_NOW
  );
  const rootOf = (row: DocumentWithProject) =>
    toArtifactStatusFromDocument(row.status).root;
  if (searchParams.get("view") === ListPageView.Groups) {
    return {
      groups: Object.values(ARTIFACT_STATUS_ROOT).map((key) => ({
        key,
        count: documents.filter((row) => rootOf(row) === key).length,
      })),
      total: documents.length,
      pageInfo,
    };
  }
  const groupKey = searchParams.get("groupKey");
  const rows =
    groupKey === null
      ? documents
      : documents.filter((row) => rootOf(row) === groupKey);
  return keysetStoryPage(
    DOCUMENTS_KEYSET_STORY_LIST,
    rows,
    searchParams,
    pageInfo
  );
}

const DOCUMENTS_KEYSET_STORY_NOW = "2026-11-04T18:00:00.000Z";
const DOCUMENTS_KEYSET_STORY_LIST = "Documents";

/** The types the Documents index reads. */
type DocumentsIndexType =
  | typeof DocumentType.Doc
  | typeof DocumentType.ImplementationPlan
  | typeof DocumentType.Prd;
