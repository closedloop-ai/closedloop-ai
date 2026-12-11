import { createHash } from "node:crypto";
import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { DocumentStatus } from "@repo/api/src/types/document";
import {
  LIST_PAGE_EMPTY_GROUP_KEY,
  LIST_PAGE_GROUP_KEY_MAX_LENGTH,
  type ListGroupHeader,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import { ListQueryRefusal } from "@repo/api/src/types/list-query-expression";
import {
  LIST_QUERY_CUSTOM_FIELD_PREFIX,
  SessionListField,
} from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { User } from "@repo/api/src/types/user";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it, vi } from "vitest";
import {
  HOUR_MS,
  type SessionSpec,
  type SessionWorld,
  seedSessions,
  seedSessionWorld,
} from "@/__tests__/integration/session-list-compiled.test-helpers";
import {
  createMockRequest,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import { createTestOrganization } from "@/__tests__/utils/db-helpers";
import {
  readSessionListKeyset,
  readSessionListKeysetGroups,
} from "@/app/agent-sessions/service/session-list-compiled-read";
import type { AuthContext } from "@/lib/auth/with-auth";

let mockAuthContext: AuthContext;
vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    async (request: unknown) =>
      handler(mockAuthContext, request, Promise.resolve({})),
}));

import { GET } from "@/app/agent-sessions/route";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const NOW = Date.now();
const MAX_PAGES = 20;

describeIfDb("Sessions keyset custom-field groups", () => {
  it("counts an ENUM level by option in the option's declared order, the empty group last", async () => {
    const world = await seedSessionWorld();
    const ids = await seedSessions(
      world,
      [1, 2, 3, 4, 5].map((hoursAgo) => ended(hoursAgo))
    );
    const stage = await createEnumField(world.organizationId, [
      "Later",
      "Sooner",
    ]);
    await setEnum(world, stage, ids[0], "Later");
    await setEnum(world, stage, ids[1], "Sooner");
    await setEnum(world, stage, ids[2], "Later");
    await setEnum(world, stage, ids[3], null);

    const groups = await readGroups(world, stage.field);

    expect(groups).toEqual({
      groups: [
        { key: stage.options.Sooner, count: 1 },
        { key: stage.options.Later, count: 2 },
        { key: null, count: 2 },
      ],
      total: 5,
    });
  });

  it("walks one ENUM group across a keyset boundary and the empty group, every row once", async () => {
    const world = await seedSessionWorld();
    const ids = await seedSessions(
      world,
      [1, 2, 3, 4, 5].map((hoursAgo) => ended(hoursAgo))
    );
    const stage = await createEnumField(world.organizationId, ["Later"]);
    for (const id of [ids[0], ids[2], ids[4]]) {
      await setEnum(world, stage, id, "Later");
    }

    const later = await walkGroup(
      world,
      stage.field,
      stage.options.Later ?? ""
    );
    const empty = await walkGroup(
      world,
      stage.field,
      LIST_PAGE_EMPTY_GROUP_KEY
    );

    expect(later).toEqual([
      { ids: [ids[0], ids[2]], more: true },
      { ids: [ids[4]], more: false },
    ]);
    expect(empty.flatMap((page) => page.ids)).toEqual([ids[1], ids[3]]);
  });

  it("nests a custom-field level under a built-in one and pages a cell by both keys", async () => {
    const world = await seedSessionWorld();
    const ids = await seedSessions(world, [
      ended(1, { model: "opus" }),
      ended(2, { model: "opus" }),
      ended(3, { model: null }),
    ]);
    const stage = await createEnumField(world.organizationId, ["Later"]);
    await setEnum(world, stage, ids[1], "Later");
    await setEnum(world, stage, ids[2], "Later");

    const nested = await readGroups(world, SessionListField.Model, stage.field);
    const cell = await readSessionListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 10,
        groupBy: SessionListField.Model,
        groupKey: "opus",
        secondaryGroupBy: stage.field,
        secondaryGroupKey: LIST_PAGE_EMPTY_GROUP_KEY,
        includeAggregates: false,
      },
      { organizationId: world.organizationId }
    );

    expect(nested.groups).toEqual([
      {
        key: "opus",
        count: 2,
        subgroups: [
          { key: stage.options.Later, count: 1 },
          { key: null, count: 1 },
        ],
      },
      {
        key: null,
        count: 1,
        subgroups: [{ key: stage.options.Later, count: 1 }],
      },
    ]);
    expect(cell.ok && cell.body.items.map((item) => item.id)).toEqual([ids[0]]);
  });

  it("groups DATE by its stored display value, PEOPLE by that value's digest and REFERENCE by its target, naming the last two", async () => {
    const world = await seedSessionWorld();
    const ids = await seedSessions(
      world,
      [1, 2, 3].map((hoursAgo) => ended(hoursAgo))
    );
    const due = await createField(world.organizationId, CustomFieldType.Date);
    const people = await createField(
      world.organizationId,
      CustomFieldType.People
    );
    const spec = await createField(
      world.organizationId,
      CustomFieldType.Reference
    );
    const target = await createDocument(world.organizationId);
    for (const id of [ids[0], ids[1]]) {
      await setValue(world, due, id, {
        dateValue: new Date("2026-12-01T00:00:00.000Z"),
        displayValue: "Dec 1, 2026",
      });
      await setValue(world, people, id, {
        peopleValueIds: [world.ownerIds[0]],
        displayValue: "ann able",
      });
    }
    await setValue(world, spec, ids[2], {
      references: { create: [{ targetArtifactId: target }] },
    });

    expect((await readGroups(world, field(due))).groups).toEqual([
      { key: "Dec 1, 2026", count: 2 },
      { key: null, count: 1 },
    ]);
    expect((await readGroups(world, field(people))).groups).toEqual([
      { key: digest("ann able"), count: 2, label: "ann able" },
      { key: null, count: 1 },
    ]);
    expect((await readGroups(world, field(spec))).groups).toEqual([
      { key: target, count: 1, label: "Spec" },
      { key: null, count: 2 },
    ]);
  });

  it("ranks REFERENCE headers by the name each carries, the target's slug else its name, not by its id", async () => {
    const world = await seedSessionWorld();
    const ids = await seedSessions(
      world,
      [1, 2, 3].map((hoursAgo) => ended(hoursAgo))
    );
    const spec = await createField(
      world.organizationId,
      CustomFieldType.Reference
    );
    const targets = [
      await createDocument(world.organizationId),
      await createDocument(world.organizationId),
    ].sort();
    const low = targets[0] ?? "";
    const high = targets[1] ?? "";
    await updateDocument(high, { name: "Alpha" });
    await updateDocument(low, { name: "Zulu", slug: "ISS-2" });
    await setValue(world, spec, ids[0], {
      references: { create: [{ targetArtifactId: low }] },
    });
    await setValue(world, spec, ids[1], {
      references: { create: [{ targetArtifactId: high }] },
    });

    expect((await readGroups(world, field(spec))).groups).toEqual([
      { key: high, count: 1, label: "Alpha" },
      { key: low, count: 1, label: "ISS-2" },
      { key: null, count: 1 },
    ]);
  });

  it("keys a PEOPLE value longer than a group key by its digest, and loads that band's members from GET /agent-sessions", async () => {
    const world = await seedSessionWorld();
    const ids = await seedSessions(
      world,
      [1, 2].map((hoursAgo) => ended(hoursAgo))
    );
    const people = await createField(
      world.organizationId,
      CustomFieldType.People
    );
    const names = Array.from(
      { length: 80 },
      (_, index) => `Person${index} P.`
    ).join(", ");
    expect(names.length).toBeGreaterThan(LIST_PAGE_GROUP_KEY_MAX_LENGTH);
    await setValue(world, people, ids[1], {
      peopleValueIds: [world.ownerIds[0]],
      displayValue: names,
    });
    mockAuthContext = createTestAuthContext({
      user: {
        ...createTestAuthContext().user,
        organizationId: world.organizationId,
        id: world.ownerIds[0],
      } as User,
    });
    const grouped = `pageMode=${ListPageMode.Keyset}&limit=2&groupBy=${encodeURIComponent(field(people))}`;

    const headers = await getJson(`${grouped}&view=${ListPageView.Groups}`);
    const [named] = headers.body.data.groups as ListGroupHeader[];
    const members = await getJson(
      `${grouped}&groupKey=${named?.key}&includeAggregates=false`
    );

    expect(headers.body.data.groups).toEqual([
      { key: digest(names), count: 1, label: names },
      { key: null, count: 1 },
    ]);
    expect(members.status).toBe(200);
    expect(
      members.body.data.items.map((item: { id: string }) => item.id)
    ).toEqual([ids[1]]);
  });

  it("orders DATE headers by the stored date, not by the display string", async () => {
    const world = await seedSessionWorld();
    const ids = await seedSessions(
      world,
      [1, 2, 3].map((hoursAgo) => ended(hoursAgo))
    );
    const due = await createField(world.organizationId, CustomFieldType.Date);
    const dates: [string, string][] = [
      ["2026-12-10T00:00:00.000Z", "Dec 10, 2026"],
      ["2026-12-02T00:00:00.000Z", "Dec 2, 2026"],
      ["2026-02-09T00:00:00.000Z", "Feb 9, 2026"],
    ];
    for (const [index, [iso, displayValue]] of dates.entries()) {
      await setValue(world, due, ids[index], {
        dateValue: new Date(iso),
        displayValue,
      });
    }

    expect((await readGroups(world, field(due))).groups).toEqual([
      { key: "Feb 9, 2026", count: 1 },
      { key: "Dec 2, 2026", count: 1 },
      { key: "Dec 10, 2026", count: 1 },
    ]);
  });

  it("refuses a field of another organization, a field not on Sessions, and a type the list does not group", async () => {
    const world = await seedSessionWorld();
    await seedSessions(world, [ended(1)]);
    const foreign = await createEnumField(await createTestOrganization(), [
      "Later",
    ]);
    const documentsOnly = await createField(
      world.organizationId,
      CustomFieldType.Enum,
      CustomFieldEntityType.Document
    );
    const text = await createField(world.organizationId, CustomFieldType.Text);

    for (const groupBy of [foreign.field, field(documentsOnly), field(text)]) {
      const read = await readSessionListKeysetGroups(
        {
          pageMode: ListPageMode.Keyset,
          limit: 2,
          view: ListPageView.Groups,
          groupBy,
        },
        { organizationId: world.organizationId }
      );
      expect(read).toEqual({
        ok: false,
        refused: {
          code: ListQueryRefusal.UnsupportedField,
          details: { field: groupBy },
        },
      });
    }
  });

  it("serves a custom-field level's headers and one group's rows from GET /agent-sessions", async () => {
    const world = await seedSessionWorld();
    const ids = await seedSessions(
      world,
      [1, 2].map((hoursAgo) => ended(hoursAgo))
    );
    const stage = await createEnumField(world.organizationId, ["Later"]);
    await setEnum(world, stage, ids[1], "Later");
    mockAuthContext = createTestAuthContext({
      user: {
        ...createTestAuthContext().user,
        organizationId: world.organizationId,
        id: world.ownerIds[0],
      } as User,
    });
    const grouped = `pageMode=${ListPageMode.Keyset}&limit=2&groupBy=${encodeURIComponent(stage.field)}`;

    const headers = await getJson(`${grouped}&view=${ListPageView.Groups}`);
    const members = await getJson(
      `${grouped}&groupKey=${stage.options.Later}&includeAggregates=false`
    );

    expect(headers.status).toBe(200);
    expect(headers.body.data.groups).toEqual([
      { key: stage.options.Later, count: 1 },
      { key: null, count: 1 },
    ]);
    expect(members.status).toBe(200);
    expect(
      members.body.data.items.map((item: { id: string }) => item.id)
    ).toEqual([ids[1]]);
  });
});

type EnumField = { id: string; field: string; options: Record<string, string> };

function ended(
  hoursAgo: number,
  overrides: Partial<SessionSpec> = {}
): SessionSpec {
  const startedAt = new Date(NOW - hoursAgo * HOUR_MS);
  const endedAt = new Date(startedAt.getTime() + 60_000);
  return {
    status: SESSION_STATUS.INACTIVE,
    startedAt,
    endedAt,
    lastActivityAt: endedAt,
    ...overrides,
  };
}

function field(id: string): string {
  return `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${id}`;
}

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

async function createField(
  organizationId: string,
  fieldType: CustomFieldType,
  entityType: CustomFieldEntityType = CustomFieldEntityType.Session
): Promise<string> {
  const created = await withDb((db) =>
    db.customField.create({
      data: {
        organizationId,
        name: `field-${fieldType}`,
        fieldType,
        entityTypes: [entityType],
        showInTable: true,
      },
      select: { id: true },
    })
  );
  return created.id;
}

async function createEnumField(
  organizationId: string,
  names: string[]
): Promise<EnumField> {
  const created = await withDb((db) =>
    db.customField.create({
      data: {
        organizationId,
        name: "Stage",
        fieldType: CustomFieldType.Enum,
        entityTypes: [CustomFieldEntityType.Session],
        showInTable: true,
        enumOptions: {
          create: names.map((name, index) => ({
            name,
            sortOrder: names.length - 1 - index,
          })),
        },
      },
      select: { id: true, enumOptions: { select: { id: true, name: true } } },
    })
  );
  return {
    id: created.id,
    field: field(created.id),
    options: Object.fromEntries(
      created.enumOptions.map((option) => [option.name, option.id])
    ),
  };
}

async function setEnum(
  world: SessionWorld,
  stage: EnumField,
  sessionId: string | undefined,
  option: string | null
): Promise<void> {
  await setValue(world, stage.id, sessionId, {
    enumValueId: option === null ? null : stage.options[option],
    displayValue: option,
  });
}

async function setValue(
  world: SessionWorld,
  customFieldId: string,
  sessionId: string | undefined,
  data: {
    enumValueId?: string | null;
    dateValue?: Date;
    peopleValueIds?: string[];
    displayValue?: string | null;
    references?: { create: { targetArtifactId: string }[] };
  }
): Promise<void> {
  if (sessionId === undefined) {
    throw new Error("no session to set a value on");
  }
  await withDb((db) =>
    db.customFieldValue.create({
      data: {
        customFieldId,
        organizationId: world.organizationId,
        entityType: CustomFieldEntityType.Session,
        entityId: sessionId,
        multiEnumValueIds: [],
        peopleValueIds: [],
        ...data,
      },
    })
  );
}

async function createDocument(organizationId: string): Promise<string> {
  const created = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Document,
        name: "Spec",
        status: DocumentStatus.Draft,
      },
      select: { id: true },
    })
  );
  return created.id;
}

async function updateDocument(
  id: string,
  data: { name: string; slug?: string }
): Promise<void> {
  await withDb((db) => db.artifact.update({ where: { id }, data }));
}

async function readGroups(
  world: SessionWorld,
  groupBy: string,
  secondaryGroupBy?: string
) {
  const read = await readSessionListKeysetGroups(
    {
      pageMode: ListPageMode.Keyset,
      limit: 2,
      view: ListPageView.Groups,
      groupBy,
      ...(secondaryGroupBy === undefined ? {} : { secondaryGroupBy }),
    },
    { organizationId: world.organizationId }
  );
  if (!read.ok) {
    throw new Error(`refused: ${read.refused.code}`);
  }
  return { groups: read.body.groups, total: read.body.total };
}

async function walkGroup(
  world: SessionWorld,
  groupBy: string,
  groupKey: string
) {
  const pages: { ids: string[]; more: boolean }[] = [];
  let cursor: string | undefined;
  do {
    const read = await readSessionListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 2,
        groupBy,
        groupKey,
        includeAggregates: false,
        ...(cursor === undefined ? {} : { cursor }),
      },
      { organizationId: world.organizationId }
    );
    if (!read.ok) {
      throw new Error(`refused: ${read.refused.code}`);
    }
    pages.push({
      ids: read.body.items.map((item) => item.id),
      more: read.body.hasMore,
    });
    cursor = read.body.nextCursor;
  } while (cursor !== undefined && pages.length < MAX_PAGES);
  return pages;
}

async function getJson(query: string) {
  const response = await GET(
    createMockRequest({ url: `http://localhost:3002/agent-sessions?${query}` }),
    { params: Promise.resolve({}) }
  );
  return { status: response.status, body: await response.json() };
}
