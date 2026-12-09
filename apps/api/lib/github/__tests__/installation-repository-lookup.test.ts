import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  withDb: vi.fn(),
  GitHubInstallationStatus: {
    PENDING_CLAIM: "PENDING_CLAIM",
    ACTIVE: "ACTIVE",
    SUSPENDED: "SUSPENDED",
    UNINSTALLED: "UNINSTALLED",
  },
  Prisma: {
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings: Array.from(strings),
      values,
    }),
  },
}));

import { withDb } from "@repo/database";
import {
  findCoveringInstallation,
  findInstallationRepositoryId,
} from "@/lib/github/installation-repository-lookup";

type CapturedSql = { strings: string[]; values: unknown[] };

const mockWithDb = withDb as unknown as ReturnType<typeof vi.fn>;

const ORG = "11111111-1111-4111-8111-111111111111";

function captureQuery(rows: unknown[]): () => CapturedSql {
  let captured: CapturedSql | null = null;
  mockWithDb.mockImplementation(
    (
      fn: (db: {
        $queryRaw: (sql: CapturedSql) => Promise<unknown[]>;
      }) => unknown
    ) =>
      fn({
        $queryRaw: (sql: CapturedSql) => {
          captured = sql;
          return Promise.resolve(rows);
        },
      })
  );
  return () => {
    if (captured === null) {
      throw new Error("the reader never issued a $queryRaw statement");
    }
    return captured;
  };
}

function sqlText(captured: CapturedSql): string {
  return captured.strings.join(" ? ");
}

describe("findCoveringInstallation", () => {
  it("compares LOWER(full_name) against the normalized name instead of ILIKE", async () => {
    const read = captureQuery([{ installationId: "install-77" }]);

    const result = await findCoveringInstallation(ORG, "Acme/Widgets.git");

    expect(result).toEqual({ installationId: "install-77" });
    const captured = read();
    const text = sqlText(captured);
    expect(text).toContain("LOWER(repository.full_name) =");
    expect(text).not.toContain("ILIKE");
    expect(captured.values).toEqual([ORG, "ACTIVE", "acme/widgets"]);
  });

  it("scopes to the org's ACTIVE installation and to non-tombstoned repos", async () => {
    const read = captureQuery([]);

    await findCoveringInstallation(ORG, "acme/widgets");

    const text = sqlText(read());
    expect(text).toContain("installation.organization_id =");
    expect(text).toContain("installation.status =");
    expect(text).toContain('::"GitHubInstallationStatus"');
    expect(text).toContain("repository.removed_at IS NULL");
  });

  it("returns null when no ACTIVE installation covers the repo", async () => {
    captureQuery([]);

    expect(await findCoveringInstallation(ORG, "acme/widgets")).toBeNull();
  });
});

describe("findInstallationRepositoryId", () => {
  it("compares LOWER(full_name) against the normalized name instead of ILIKE", async () => {
    const read = captureQuery([{ id: "repo-row" }]);

    const result = await findInstallationRepositoryId(ORG, "Acme/Widgets");

    expect(result).toBe("repo-row");
    const captured = read();
    const text = sqlText(captured);
    expect(text).toContain("LOWER(repository.full_name) =");
    expect(text).not.toContain("ILIKE");
    expect(captured.values).toEqual([ORG, "acme/widgets"]);
  });

  it("does not filter on installation status", async () => {
    const read = captureQuery([]);

    await findInstallationRepositoryId(ORG, "acme/widgets");

    const text = sqlText(read());
    expect(text).not.toContain("installation.status");
    expect(text).toContain("repository.removed_at IS NULL");
  });

  it("returns null when the org's installation has no such repo", async () => {
    captureQuery([]);

    expect(await findInstallationRepositoryId(ORG, "acme/widgets")).toBeNull();
  });
});
