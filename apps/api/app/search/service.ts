import { normalizeArtifactSubtype } from "@repo/api/src/types/artifact";
import { ProjectStatus } from "@repo/api/src/types/project";
import type {
  DocumentSearchResult,
  GlobalSearchResponse,
  ProjectSearchResult,
} from "@repo/api/src/types/search";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { basicUserSelect } from "@/lib/db-utils";
import {
  sourceVisibleArtifactWhere,
  sourceVisibleProjectWhere,
} from "@/lib/github/source-access";
import {
  orgCheckedUserSelect,
  projectAssigneeInOrganization,
} from "@/lib/user-org-membership";

const SEARCH_LIMIT = 25;
const SEARCH_ORDER = {
  orderBy: [{ updatedAt: "desc" as const }, { id: "desc" as const }],
  take: SEARCH_LIMIT,
};

const artifactSearchSelect = {
  id: true,
  name: true,
  slug: true,
  subtype: true,
  status: true,
  priority: true,
  updatedAt: true,
  assignee: basicUserSelect,
  project: { where: sourceVisibleProjectWhere(), select: { name: true } },
} as const;

function ilike(query: string) {
  return { contains: query, mode: "insensitive" } as const;
}

const SUBTYPE_LABELS: Record<ArtifactSubtype, string> = {
  [ArtifactSubtype.PRD]: "prd",
  [ArtifactSubtype.IMPLEMENTATION_PLAN]: "implementation plan",
  [ArtifactSubtype.TEMPLATE]: "template",
  [ArtifactSubtype.FEATURE]: "feature",
  [ArtifactSubtype.DOC]: "document",
  [ArtifactSubtype.ISSUE]: "issue",
};

function matchingSubtypes(query: string): ArtifactSubtype[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [];
  }
  const matched = (Object.keys(SUBTYPE_LABELS) as ArtifactSubtype[]).filter(
    (subtype) =>
      SUBTYPE_LABELS[subtype].includes(q) || subtype.toLowerCase().includes(q)
  );
  return [
    ...new Set(matched.map((subtype) => normalizeArtifactSubtype(subtype))),
  ];
}

export const searchService = {
  async search(
    organizationId: string,
    query: string
  ): Promise<GlobalSearchResponse> {
    const [documents, projects] = await Promise.all([
      searchDocuments(organizationId, query),
      searchProjects(organizationId, query),
    ]);

    return { query, documents, projects };
  },

  async searchByTag(
    organizationId: string,
    tagId: string
  ): Promise<GlobalSearchResponse> {
    const tag = await withDb((db) =>
      db.tag.findFirst({
        where: { id: tagId, organizationId },
        select: { name: true },
      })
    );

    if (!tag) {
      return { query: "", tagId, documents: [], projects: [] };
    }

    const rows = await withDb((db) =>
      db.artifact.findMany({
        where: {
          organizationId,
          type: ArtifactType.DOCUMENT,
          AND: [sourceVisibleArtifactWhere(organizationId)],
          tagArtifacts: { some: { tagId } },
        },
        select: artifactSearchSelect,
        ...SEARCH_ORDER,
      })
    );

    const documents = rows.flatMap((r) => {
      if (r.subtype === null) {
        return [];
      }
      return [
        {
          id: r.id,
          title: r.name,
          slug: r.slug ?? "",
          type: normalizeArtifactSubtype(r.subtype),
          status: r.status as DocumentSearchResult["status"],
          priority: r.priority,
          projectName: r.project?.name ?? null,
          assignee: r.assignee,
          updatedAt: r.updatedAt,
        },
      ];
    });

    return {
      query: "",
      tagId,
      tagName: tag.name,
      documents,
      projects: [],
    };
  },
};

async function searchDocuments(
  organizationId: string,
  query: string
): Promise<DocumentSearchResult[]> {
  const subtypes = matchingSubtypes(query);
  const broadClauses = [
    ...(subtypes.length > 0 ? [{ subtype: { in: subtypes } }] : []),
    { tagArtifacts: { some: { tag: { organizationId, name: ilike(query) } } } },
  ];
  const [textRows, broadRows] = await Promise.all([
    withDb((db) =>
      db.artifact.findMany({
        where: {
          organizationId,
          type: ArtifactType.DOCUMENT,
          AND: [sourceVisibleArtifactWhere(organizationId)],
          OR: [{ name: ilike(query) }, { slug: ilike(query) }],
        },
        select: artifactSearchSelect,
        ...SEARCH_ORDER,
      })
    ),
    withDb((db) =>
      db.artifact.findMany({
        where: {
          organizationId,
          type: ArtifactType.DOCUMENT,
          AND: [sourceVisibleArtifactWhere(organizationId)],
          OR: broadClauses,
        },
        select: artifactSearchSelect,
        ...SEARCH_ORDER,
      })
    ),
  ]);

  const seen = new Set<string>();
  const rows: typeof textRows = [];
  for (const row of [...textRows, ...broadRows]) {
    if (seen.has(row.id)) {
      continue;
    }
    seen.add(row.id);
    rows.push(row);
    if (rows.length >= SEARCH_LIMIT) {
      break;
    }
  }

  const mapped = rows.flatMap((r) => {
    if (r.subtype === null) {
      return [];
    }
    return [
      {
        id: r.id,
        title: r.name,
        slug: r.slug ?? "",
        type: normalizeArtifactSubtype(r.subtype),
        status: r.status as DocumentSearchResult["status"],
        priority: r.priority,
        projectName: r.project?.name ?? null,
        assignee: r.assignee,
        updatedAt: r.updatedAt,
      },
    ];
  });

  return rankBySlugMatch(query, mapped, (r) => r.slug);
}

async function searchProjects(
  organizationId: string,
  query: string
): Promise<ProjectSearchResult[]> {
  const rows = await withDb((db) =>
    db.project.findMany({
      where: {
        organizationId,
        status: { not: ProjectStatus.Archived },
        AND: [sourceVisibleProjectWhere(organizationId)],
        OR: [
          { name: ilike(query) },
          { description: ilike(query) },
          { slug: ilike(query) },
        ],
      },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        priority: true,
        updatedAt: true,
        assignee: orgCheckedUserSelect,
        teams: {
          select: {
            team: { select: { id: true, name: true } },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: 1,
        },
      },
      ...SEARCH_ORDER,
    })
  );

  return rankBySlugMatch(
    query,
    rows.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      status: r.status,
      priority: r.priority,
      teamName: r.teams[0]?.team.name ?? null,
      teamId: r.teams[0]?.team.id ?? null,
      assignee: projectAssigneeInOrganization(
        { id: r.id, organizationId },
        r.assignee
      ),
      updatedAt: r.updatedAt,
    })),
    (r) => r.slug
  );
}

function rankBySlugMatch<T>(
  query: string,
  results: T[],
  getSlug: (item: T) => string | null | undefined
): T[] {
  const normalizedQuery = query.toLowerCase();
  const exactMatches: T[] = [];
  const rest: T[] = [];
  for (const item of results) {
    const slug = getSlug(item);
    if (slug && slug.toLowerCase() === normalizedQuery) {
      exactMatches.push(item);
    } else {
      rest.push(item);
    }
  }
  return [...exactMatches, ...rest];
}
