import { SESSION_FRUSTRATION_SETTING_KEY } from "@repo/api/src/types/settings";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: vi.fn(),
  withDbTx: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: Object.assign(mocks.withDb, { tx: mocks.withDbTx }),
  Prisma: {
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings: [...strings],
      text: strings.join("?"),
      values,
    }),
  },
}));

import type { RenderedSqlStatement } from "@/__tests__/support/organizations/render-settings-sql";
import {
  renderedWhereClause,
  renderSql,
} from "@/__tests__/support/organizations/render-settings-sql";
import {
  organizationSettingsWriteStatements,
  SETTINGS_WRITE_STATEMENT_COUNT,
} from "@/__tests__/support/organizations/settings-write-statements";
import { organizationSettingsNotPersistedMessage } from "@/lib/organization-settings-write";
import {
  FRUSTRATION_SETTING_WRITE_SUBJECT,
  frustrationSettingService,
} from "./frustration-setting-service";

function installDb(db: Record<string, unknown>) {
  const run = (cb: (client: unknown) => unknown) => Promise.resolve(cb(db));
  mocks.withDb.mockImplementation(run);
  mocks.withDbTx.mockImplementation(run);
}

describe("frustrationSettingService", () => {
  beforeEach(() => {
    mocks.withDb.mockReset();
    mocks.withDbTx.mockReset();
  });

  it("defaults to disabled when the org has no settings", async () => {
    installDb({
      organization: {
        findUnique: vi.fn(() => Promise.resolve({ settings: null })),
      },
    });

    const enabled =
      await frustrationSettingService.isFrustrationEnabled("org-1");

    expect(enabled).toBe(false);
  });

  it("defaults to disabled when the key is absent or not boolean-true", async () => {
    installDb({
      organization: {
        findUnique: vi.fn(() =>
          Promise.resolve({
            settings: {
              computeMode: "LOOPS",
              [SESSION_FRUSTRATION_SETTING_KEY]: "true",
            },
          })
        ),
      },
    });

    const enabled =
      await frustrationSettingService.isFrustrationEnabled("org-1");

    expect(enabled).toBe(false);
  });

  it("returns true only when the setting is boolean true", async () => {
    installDb({
      organization: {
        findUnique: vi.fn(() =>
          Promise.resolve({
            settings: { [SESSION_FRUSTRATION_SETTING_KEY]: true },
          })
        ),
      },
    });

    const enabled =
      await frustrationSettingService.isFrustrationEnabled("org-1");

    expect(enabled).toBe(true);
  });

  function installAtomicWriteDb(rowsUpdated = 1) {
    const executeRaw = vi.fn(
      (_sql: RenderedSqlStatement): Promise<number> =>
        Promise.resolve(rowsUpdated)
    );
    const findUnique = vi.fn(() =>
      Promise.resolve({ settings: { computeMode: "LOOPS" } })
    );
    const update = vi.fn(() => Promise.resolve({}));
    const organization = { findUnique, update };
    mocks.withDbTx.mockImplementation((cb: (client: unknown) => unknown) =>
      Promise.resolve(cb({ $executeRaw: executeRaw, organization }))
    );
    mocks.withDb.mockImplementation((cb: (client: unknown) => unknown) =>
      Promise.resolve(cb({ organization }))
    );
    return { executeRaw, findUnique, update };
  }

  it("runs the settings write inside a transaction, so the row-count guard can roll back", async () => {
    const { executeRaw } = installAtomicWriteDb();

    await frustrationSettingService.setFrustrationEnabled("org-1", true);

    expect(mocks.withDbTx).toHaveBeenCalledOnce();
    expect(mocks.withDb).not.toHaveBeenCalled();
    expect(executeRaw).toHaveBeenCalledTimes(SETTINGS_WRITE_STATEMENT_COUNT);
  });

  it("re-stamps updated_at in a second statement, from behind the row lock", async () => {
    const { executeRaw } = installAtomicWriteDb();

    await frustrationSettingService.setFrustrationEnabled("org-1", true);

    const { settings, stamp } = organizationSettingsWriteStatements(
      executeRaw.mock.calls
    );
    expect(settings.text).toContain("jsonb_set");
    expect(renderSql(stamp)).toContain('"updated_at" = GREATEST("updated_at"');
    expect(stamp.values[0]).toBeInstanceOf(Date);
    expect(renderedWhereClause(stamp)).toBe('"id" = "org-1"::uuid');
  });

  it("patches only its own key atomically via jsonb_set (no read-modify-write of the whole blob)", async () => {
    const { executeRaw, findUnique, update } = installAtomicWriteDb();

    await frustrationSettingService.setFrustrationEnabled("org-1", true);

    expect(findUnique).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    const stmt = executeRaw.mock.calls[0][0];
    expect(stmt.text).toContain("jsonb_set");
    expect(stmt.text).toContain('UPDATE "organizations"');
    expect(stmt.text).toContain('COALESCE("settings"');
    expect(stmt.values).toContain(SESSION_FRUSTRATION_SETTING_KEY);
    expect(stmt.values).toContain(true);
    expect(renderedWhereClause(stmt)).toBe('"id" = "org-1"::uuid');
  });

  it("binds the caller's organization id rather than a fixed one", async () => {
    const { executeRaw } = installAtomicWriteDb();

    await frustrationSettingService.setFrustrationEnabled("org-2", false);

    expect(renderedWhereClause(executeRaw.mock.calls[0][0])).toBe(
      '"id" = "org-2"::uuid'
    );
    expect(executeRaw.mock.calls[0][0].values).toContain(false);
  });

  it("reports failure rather than success when no organization row matched", async () => {
    const { executeRaw } = installAtomicWriteDb(0);

    await expect(
      frustrationSettingService.setFrustrationEnabled("org-1", true)
    ).rejects.toThrow(
      organizationSettingsNotPersistedMessage(
        FRUSTRATION_SETTING_WRITE_SUBJECT,
        "org-1"
      )
    );
    expect(executeRaw).toHaveBeenCalledOnce();
  });
});
