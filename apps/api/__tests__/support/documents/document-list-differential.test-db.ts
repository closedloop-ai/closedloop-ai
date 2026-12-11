import { ArtifactType } from "@repo/api/src/types/artifact";
import { Priority } from "@repo/api/src/types/common";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import {
  DocumentStatus,
  DocumentType,
  DocumentTypeAlias,
  type DocumentWithProject,
  IssueStatus,
} from "@repo/api/src/types/document";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import { ProjectStatus } from "@repo/api/src/types/project";
import { withDb } from "@repo/database";
import {
  type Corpus,
  type LegacyCombination,
  legacyOptions,
  legacyToKeyset,
} from "@/__tests__/support/documents/document-list-differential.test-fixtures";
import {
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import type { DocumentListScope } from "@/app/documents/document-list-definition";
import { readDocumentListKeyset } from "@/app/documents/document-list-keyset";
import {
  compileDocumentList,
  countDocumentList,
  readDocumentListIds,
} from "@/app/documents/document-list-offset-read";

export const DIFFERENTIAL_SEED = 13_034;
export const DIFFERENTIAL_ARTIFACTS = 40;
const DAY_MS = 86_400_000;
const WORDS = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot"];
const TEXT_VALUES = [
  "alpha",
  "bravo",
  "Bravo",
  "éclair",
  "Zulu",
  "re-do",
  "red",
  "reef",
];
const STATUSES_BY_SUBTYPE = {
  [DocumentType.Prd]: [
    DocumentStatus.Draft,
    DocumentStatus.Approved,
    DocumentStatus.Obsolete,
  ],
  [DocumentType.Doc]: [DocumentStatus.InReview, DocumentStatus.Executed],
  [DocumentType.ImplementationPlan]: [
    DocumentStatus.Draft,
    DocumentStatus.ChangesRequested,
  ],
  [DocumentType.Feature]: [
    IssueStatus.Todo,
    IssueStatus.Done,
    IssueStatus.Canceled,
    DocumentStatus.Obsolete,
  ],
} as const;

export async function walkKeyset(
  corpus: Corpus,
  combination: LegacyCombination,
  random: () => number,
  group?: {
    groupBy: string;
    groupKey: string;
    secondaryGroupBy?: string;
    secondaryGroupKey?: string;
  },
  pageLimit?: number
): Promise<{
  items: DocumentWithProject[];
  ids: string[];
  total: number | undefined;
}> {
  const { scope, listQuery, search } = legacyToKeyset(corpus, combination);
  const limit = pageLimit ?? 1 + Math.floor(random() * 15);
  const items: DocumentWithProject[] = [];
  let total: number | undefined;
  let cursor: string | undefined;
  for (let page = 0; page <= DIFFERENTIAL_ARTIFACTS; page++) {
    const read = await readDocumentListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit,
        listQuery,
        search,
        cursor,
        ...group,
      },
      {
        ...scope,
        organizationId: corpus.organizationId,
        viewerUserId: corpus.viewerId,
      } satisfies DocumentListScope
    );
    if (!(read.ok && "items" in read.body)) {
      throw new Error(`keyset refused: ${JSON.stringify(read)}`);
    }
    items.push(...read.body.items);
    total ??= read.body.total;
    cursor = read.body.nextCursor;
    if (cursor === undefined) {
      return { items, ids: items.map((item) => item.id), total };
    }
  }
  throw new Error("keyset walk did not terminate");
}

export async function walkOffset(
  corpus: Corpus,
  combination: LegacyCombination,
  random: () => number
): Promise<{ ids: string[]; unbounded: string[]; total: number }> {
  const compiled = await compileDocumentList(
    legacyOptions(corpus, combination),
    new Date()
  );
  if (!compiled.ok) {
    throw new Error(`offset compile refused: ${compiled.error}`);
  }
  const take = 1 + Math.floor(random() * 15);
  const ids: string[] = [];
  for (let skip = 0; skip <= DIFFERENTIAL_ARTIFACTS; skip += take) {
    const page = await readDocumentListIds(compiled.value, { take, skip });
    ids.push(...page);
    if (page.length < take) {
      break;
    }
  }
  return {
    ids,
    unbounded: await readDocumentListIds(compiled.value, { skip: 0 }),
    total: await countDocumentList(compiled.value),
  };
}

export async function seedCorpus(): Promise<Corpus> {
  const random = seededRandom(DIFFERENTIAL_SEED + 1);
  const pick = <T>(values: readonly T[]): T =>
    values[Math.floor(random() * values.length)] as T;
  const organizationId = await createTestOrganization();
  const otherOrganizationId = await createTestOrganization();
  const viewer = await createTestUser(organizationId, {
    firstName: "Vera",
    lastName: "Viewer",
  });
  const other = await createTestUser(organizationId, {
    firstName: "Abe",
    lastName: "Other",
  });
  const activeProject = await createTestProject(organizationId, viewer.id);
  const archivedProject = await createTestProject(organizationId, viewer.id, {
    status: ProjectStatus.Archived,
  });
  const tags = await Promise.all(
    ["red", "blue"].map((name) =>
      withDb((db) =>
        db.tag.create({
          data: { organizationId, name, color: name, createdById: viewer.id },
          select: { id: true },
        })
      )
    )
  );
  const field = (name: string, fieldType: CustomFieldType) =>
    withDb((db) =>
      db.customField.create({
        data: {
          organizationId,
          name,
          fieldType,
          entityTypes: [CustomFieldEntityType.Document],
          showInTable: true,
          isSortable: true,
          isSearchable: true,
        },
        select: { id: true },
      })
    );
  const enumField = await field("Tier", CustomFieldType.Enum);
  const textField = await field("Codename", CustomFieldType.Text);
  const numberField = await field("Points", CustomFieldType.Number);
  const options = await Promise.all(
    [3, 1, 2].map((sortOrder) =>
      withDb((db) =>
        db.customFieldEnumOption.create({
          data: {
            customFieldId: enumField.id,
            name: `Tier ${sortOrder}`,
            sortOrder,
          },
          select: { id: true },
        })
      )
    )
  );
  const now = Date.now();
  const sharedCreatedAt = new Date(now - 3 * DAY_MS);
  const emptySlug = new Set<string>();
  const unassigned = new Set<string>();
  const textSortValue = new Map<string, string | null>();
  for (let index = 0; index < DIFFERENTIAL_ARTIFACTS; index++) {
    const subtype = pick(
      Object.keys(STATUSES_BY_SUBTYPE) as (keyof typeof STATUSES_BY_SUBTYPE)[]
    );
    const slug =
      index === 1
        ? ""
        : pick([`ISS-${index + 1}`, `ISS-${(index % 7) + 1}0`, null]);
    const assigneeId = pick([viewer.id, other.id, null]);
    const artifact = await withDb((db) =>
      db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.Document,
          subtype:
            subtype === DocumentType.Feature && random() < 0.3
              ? DocumentTypeAlias.Issue
              : subtype,
          name: `${pick(WORDS)} ${pick(WORDS)} ${index % 5}`,
          slug: slug === "" || slug === null ? slug : `${slug}-${index}`,
          status: pick(STATUSES_BY_SUBTYPE[subtype]),
          priority: pick([...Object.values(Priority), null]),
          assigneeId,
          createdById: pick([viewer.id, other.id, null]),
          projectId: pick([activeProject, archivedProject, null, null]),
          sortOrder: pick([1000, 2000, 3000, null]),
          createdAt:
            index % 6 === 0
              ? sharedCreatedAt
              : new Date(now - index * 3_600_000),
          updatedAt: new Date(
            now - Math.floor(random() * 20) * DAY_MS - 60_000
          ),
        },
        select: { id: true },
      })
    );
    if (!slug) {
      emptySlug.add(artifact.id);
    }
    if (assigneeId === null) {
      unassigned.add(artifact.id);
    }
    const text = await seedRelations(artifact.id, {
      organizationId,
      viewerId: viewer.id,
      tags,
      random,
      enumFieldId: enumField.id,
      textFieldId: textField.id,
      numberFieldId: numberField.id,
      options,
    });
    textSortValue.set(artifact.id, text ? text : null);
  }
  await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId: otherOrganizationId,
        type: ArtifactType.Document,
        subtype: DocumentType.Prd,
        name: "alpha other org",
        status: DocumentStatus.Draft,
      },
    })
  );
  return {
    organizationId,
    viewerId: viewer.id,
    userIds: [viewer.id, other.id],
    projectIds: [activeProject, archivedProject],
    tagIds: tags.map((tag) => tag.id),
    enumFieldId: enumField.id,
    enumOptionIds: options.map((option) => option.id),
    textFieldId: textField.id,
    numberFieldId: numberField.id,
    words: WORDS,
    textFilterValues: ["alpha", "Bravo"],
    textSortValue,
    statuses: [...new Set(Object.values(STATUSES_BY_SUBTYPE).flat())],
    emptySlug,
    unassigned,
    now,
  };
}

async function seedRelations(
  artifactId: string,
  seed: {
    organizationId: string;
    viewerId: string;
    tags: { id: string }[];
    random: () => number;
    enumFieldId: string;
    textFieldId: string;
    numberFieldId: string;
    options: { id: string }[];
  }
): Promise<string | undefined> {
  const { random, organizationId } = seed;
  const value = (customFieldId: string, data: Record<string, unknown>) =>
    withDb((db) =>
      db.customFieldValue.create({
        data: {
          customFieldId,
          organizationId,
          entityType: CustomFieldEntityType.Document,
          entityId: artifactId,
          multiEnumValueIds: [],
          peopleValueIds: [],
          ...data,
        },
      })
    );
  for (const tag of seed.tags) {
    if (random() < 0.4) {
      await withDb((db) =>
        db.tagArtifact.create({ data: { tagId: tag.id, artifactId } })
      );
    }
  }
  if (random() < 0.4) {
    await withDb((db) =>
      db.favoriteArtifact.create({
        data: { userId: seed.viewerId, artifactId },
      })
    );
  }
  if (random() < 0.7) {
    const option = seed.options[Math.floor(random() * seed.options.length)];
    await value(seed.enumFieldId, {
      enumValueId: random() < 0.1 ? null : option?.id,
    });
  }
  let text: string | undefined;
  if (random() < 0.7) {
    const word = TEXT_VALUES[Math.floor(random() * TEXT_VALUES.length)] ?? "";
    text = random() < 0.1 ? "" : word;
    await value(seed.textFieldId, { textValue: text, displayValue: word });
  }
  if (random() < 0.7) {
    await value(seed.numberFieldId, { numberValue: Math.floor(random() * 4) });
  }
  return text;
}

const PARK_MILLER_MODULUS = 2_147_483_647;
const PARK_MILLER_MULTIPLIER = 48_271;

export function seededRandom(seed: number): () => number {
  let state = seed % PARK_MILLER_MODULUS;
  return () => {
    state = (state * PARK_MILLER_MULTIPLIER) % PARK_MILLER_MODULUS;
    return state / PARK_MILLER_MODULUS;
  };
}
