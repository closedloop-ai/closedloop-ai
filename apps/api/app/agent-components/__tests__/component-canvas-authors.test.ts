import { describe, expect, it } from "vitest";
import { GITHUB_SHADOW_CLERK_PREFIX } from "@/app/comments/github-shadow-identity";
import { AUTHORED_REVISION_SOURCE } from "../authored-revision-source";
import { resolveCanvasAuthorsByDefinitionHash } from "../component-canvas-authors";

const ORG = "org-1";
const OTHER_ORG = "org-2";

type UserRow = {
  id: string;
  organizationId: string;
  clerkId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
};
type DefinitionVersionRow = {
  id: string;
  organizationId: string;
  definitionHash: string;
};
type ComponentVersionRow = {
  organizationId: string;
  source: string;
  definitionVersionId: string | null;
  authoredById: string | null;
  createdAt: Date;
};
type EditorRow = { definitionVersionId: string; userId: string };

type ComponentVersionWhere = {
  organizationId?: string;
  source?: string;
  authoredBy?: { organizationId?: string };
  definitionVersion?: {
    organizationId?: string;
    definitionHash?: { in: string[] };
  };
};

function makeDb(data: {
  users: UserRow[];
  definitionVersions: DefinitionVersionRow[];
  componentVersions: ComponentVersionRow[];
  editors: EditorRow[];
}) {
  const userById = new Map(data.users.map((user) => [user.id, user]));
  const versionById = new Map(
    data.definitionVersions.map((version) => [version.id, version])
  );
  const matches = (row: ComponentVersionRow, where: ComponentVersionWhere) => {
    const user = row.authoredById ? userById.get(row.authoredById) : undefined;
    const version = row.definitionVersionId
      ? versionById.get(row.definitionVersionId)
      : undefined;
    return (
      (where.organizationId === undefined ||
        row.organizationId === where.organizationId) &&
      (where.source === undefined || row.source === where.source) &&
      (where.authoredBy === undefined ||
        (user !== undefined &&
          (where.authoredBy.organizationId === undefined ||
            user.organizationId === where.authoredBy.organizationId))) &&
      (where.definitionVersion === undefined ||
        (version !== undefined &&
          (where.definitionVersion.organizationId === undefined ||
            version.organizationId ===
              where.definitionVersion.organizationId) &&
          (where.definitionVersion.definitionHash === undefined ||
            where.definitionVersion.definitionHash.in.includes(
              version.definitionHash
            ))))
    );
  };
  return {
    agentComponentVersion: {
      findMany: ({ where }: { where: ComponentVersionWhere }) =>
        Promise.resolve(
          data.componentVersions
            .filter((row) => matches(row, where))
            .map((row) => {
              const user = row.authoredById
                ? userById.get(row.authoredById)
                : undefined;
              const version = row.definitionVersionId
                ? versionById.get(row.definitionVersionId)
                : undefined;
              return {
                definitionVersionId: row.definitionVersionId,
                createdAt: row.createdAt,
                definitionVersion: version
                  ? { definitionHash: version.definitionHash }
                  : null,
                authoredBy: user
                  ? {
                      id: user.id,
                      clerkId: user.clerkId,
                      email: user.email,
                      firstName: user.firstName,
                      lastName: user.lastName,
                    }
                  : null,
              };
            })
        ),
    },
    definitionVersionEditor: {
      findMany: ({
        where,
      }: {
        where: { definitionVersionId?: { in: string[] } };
      }) =>
        Promise.resolve(
          data.editors.filter(
            (row) =>
              where.definitionVersionId === undefined ||
              where.definitionVersionId.in.includes(row.definitionVersionId)
          )
        ),
    },
  } as unknown as Parameters<typeof resolveCanvasAuthorsByDefinitionHash>[0];
}

function user(id: string, overrides: Partial<UserRow> = {}): UserRow {
  return {
    id,
    organizationId: ORG,
    clerkId: `clerk_${id}`,
    email: `${id}@example.test`,
    firstName: null,
    lastName: null,
    ...overrides,
  };
}

function authored(
  definitionVersionId: string,
  authoredById: string,
  createdAt: string,
  overrides: Partial<ComponentVersionRow> = {}
): ComponentVersionRow {
  return {
    organizationId: ORG,
    source: AUTHORED_REVISION_SOURCE,
    definitionVersionId,
    authoredById,
    createdAt: new Date(createdAt),
    ...overrides,
  };
}

const VERSIONS: DefinitionVersionRow[] = [
  { id: "dv-1", organizationId: ORG, definitionHash: "h-1" },
  { id: "dv-2", organizationId: ORG, definitionHash: "h-2" },
  { id: "dv-foreign", organizationId: OTHER_ORG, definitionHash: "h-1" },
];

describe("resolveCanvasAuthorsByDefinitionHash (ISS-14298)", () => {
  it("names the canvas editor of a forked revision as its author", async () => {
    const db = makeDb({
      users: [user("u-ada", { firstName: "Ada", lastName: "Lovelace" })],
      definitionVersions: VERSIONS,
      componentVersions: [authored("dv-1", "u-ada", "2026-03-01T00:00:00Z")],
      editors: [{ definitionVersionId: "dv-1", userId: "u-ada" }],
    });

    const byHash = await resolveCanvasAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.get("h-1")).toEqual([
      {
        key: "closedloop:u-ada",
        name: "Ada Lovelace",
        evidenceAt: new Date("2026-03-01T00:00:00Z"),
      },
    ]);
  });

  it("never names a sync-written editor row, which has no authored partner", async () => {
    const db = makeDb({
      users: [user("u-sync"), user("u-fork")],
      definitionVersions: VERSIONS,
      componentVersions: [
        authored("dv-1", "u-fork", "2026-03-01T00:00:00Z"),
        authored("dv-1", "u-sync", "2026-03-01T00:00:00Z", { source: "" }),
      ],
      editors: [
        { definitionVersionId: "dv-1", userId: "u-sync" },
        { definitionVersionId: "dv-1", userId: "u-fork" },
        { definitionVersionId: "dv-2", userId: "u-sync" },
      ],
    });

    const byHash = await resolveCanvasAuthorsByDefinitionHash(db, ORG, [
      "h-1",
      "h-2",
    ]);

    expect(byHash.get("h-1")?.map((author) => author.key)).toEqual([
      "closedloop:u-fork",
    ]);
    expect(byHash.has("h-2")).toBe(false);
  });

  it("needs the fork's editor row: an authored row alone names nobody", async () => {
    const db = makeDb({
      users: [user("u-ada")],
      definitionVersions: VERSIONS,
      componentVersions: [authored("dv-1", "u-ada", "2026-03-01T00:00:00Z")],
      editors: [],
    });

    const byHash = await resolveCanvasAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.size).toBe(0);
  });

  it("orders by authored time, then identity key, and keeps one entry per author", async () => {
    const db = makeDb({
      users: [user("u-b"), user("u-a"), user("u-c")],
      definitionVersions: VERSIONS,
      componentVersions: [
        authored("dv-1", "u-c", "2026-03-03T00:00:00Z"),
        authored("dv-1", "u-b", "2026-03-01T00:00:00Z"),
        authored("dv-1", "u-a", "2026-03-01T00:00:00Z"),
        authored("dv-1", "u-b", "2026-03-05T00:00:00Z"),
      ],
      editors: [
        { definitionVersionId: "dv-1", userId: "u-a" },
        { definitionVersionId: "dv-1", userId: "u-b" },
        { definitionVersionId: "dv-1", userId: "u-c" },
      ],
    });

    const byHash = await resolveCanvasAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.get("h-1")).toEqual([
      {
        key: "closedloop:u-a",
        name: "u-a@example.test",
        evidenceAt: new Date("2026-03-01T00:00:00Z"),
      },
      {
        key: "closedloop:u-b",
        name: "u-b@example.test",
        evidenceAt: new Date("2026-03-01T00:00:00Z"),
      },
      {
        key: "closedloop:u-c",
        name: "u-c@example.test",
        evidenceAt: new Date("2026-03-03T00:00:00Z"),
      },
    ]);
  });

  it("reads only the caller's organization and skips shadow users", async () => {
    const db = makeDb({
      users: [
        user("u-foreign", { organizationId: OTHER_ORG }),
        user("u-shadow", { clerkId: `${GITHUB_SHADOW_CLERK_PREFIX}42` }),
      ],
      definitionVersions: VERSIONS,
      componentVersions: [
        authored("dv-foreign", "u-foreign", "2026-03-01T00:00:00Z", {
          organizationId: OTHER_ORG,
        }),
        authored("dv-1", "u-shadow", "2026-03-01T00:00:00Z"),
      ],
      editors: [
        { definitionVersionId: "dv-foreign", userId: "u-foreign" },
        { definitionVersionId: "dv-1", userId: "u-shadow" },
      ],
    });

    const byHash = await resolveCanvasAuthorsByDefinitionHash(db, ORG, ["h-1"]);

    expect(byHash.size).toBe(0);
  });
});
