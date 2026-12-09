import { afterEach, describe, expect, it, vi } from "vitest";

const { mockWithDb, mockWithDbTx, mockWithMigratorClient } = vi.hoisted(() => ({
  mockWithDb: vi.fn(),
  mockWithDbTx: vi.fn(),
  mockWithMigratorClient: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: Object.assign(mockWithDb, { tx: mockWithDbTx }),
}));

vi.mock("@/app/preview-schemas/service/migrator-connection", () => ({
  withMigratorClient: mockWithMigratorClient,
}));

import { executeDrop } from "@/app/preview-schemas/service/drop-execution";

const SAFETY_GUARD_MESSAGE =
  "Safety guard: refusing to drop non-preview schema";

const QUOTE_BEARING_SCHEMA = 'preview_a"; DROP SCHEMA public CASCADE; --';

const EXPECTED_QUOTED_DROP =
  'DROP SCHEMA IF EXISTS "preview_a""; DROP SCHEMA public CASCADE; --" CASCADE';

describe("executeDrop safety guard", () => {
  afterEach(() => {
    vi.clearAllMocks();
    mockWithMigratorClient.mockReset();
  });

  it.each(["public", "symphony"])(
    "refuses to drop non-preview schema %s without opening a connection",
    async (schemaName) => {
      await expect(executeDrop(schemaName)).rejects.toThrow(
        SAFETY_GUARD_MESSAGE
      );

      expect(mockWithMigratorClient).not.toHaveBeenCalled();
    }
  );

  it("names the refused schema in the thrown message", async () => {
    await expect(executeDrop("public")).rejects.toThrow(
      `${SAFETY_GUARD_MESSAGE} "public"`
    );
  });

  it("refuses a name that merely contains the preview prefix later on", async () => {
    await expect(executeDrop("not_preview_x")).rejects.toThrow(
      SAFETY_GUARD_MESSAGE
    );
    expect(mockWithMigratorClient).not.toHaveBeenCalled();
  });
});

describe("executeDrop identifier escaping", () => {
  afterEach(() => {
    vi.clearAllMocks();
    mockWithMigratorClient.mockReset();
  });

  it("doubles an embedded quote so the whole name stays inside one identifier", async () => {
    const statements = captureDropStatements();

    await executeDrop(QUOTE_BEARING_SCHEMA);

    expect(statements[3]).toBe(EXPECTED_QUOTED_DROP);
    expect(statements[3]).toContain('""');
  });

  it("issues the guarded DROP in one transaction on the migrator connection", async () => {
    const statements = captureDropStatements();

    await executeDrop(QUOTE_BEARING_SCHEMA);

    expect(mockWithMigratorClient).toHaveBeenCalledOnce();
    expect(statements).toEqual([
      "BEGIN",
      expect.stringContaining("SET LOCAL lock_timeout"),
      expect.stringContaining("SET LOCAL statement_timeout"),
      EXPECTED_QUOTED_DROP,
      "COMMIT",
    ]);
  });

  it("never reaches the runtime pool", async () => {
    captureDropStatements();

    await executeDrop("preview_feat_plain_1234");

    expect(mockWithDbTx).not.toHaveBeenCalled();
    expect(mockWithDb).not.toHaveBeenCalled();
  });

  it("leaves a quote-free preview name unchanged", async () => {
    const statements = captureDropStatements();

    await executeDrop("preview_feat_plain_1234");

    expect(statements[3]).toBe(
      'DROP SCHEMA IF EXISTS "preview_feat_plain_1234" CASCADE'
    );
  });
});

function captureDropStatements(): string[] {
  const statements: string[] = [];
  mockWithMigratorClient.mockImplementationOnce(
    (fn: (client: unknown) => unknown) =>
      fn({
        query: vi.fn((sql: string) => {
          statements.push(sql);
          return Promise.resolve({ rows: [] });
        }),
      })
  );
  return statements;
}
