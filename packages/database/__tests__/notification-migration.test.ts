import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sqlLineComments = /--[^\n]*/g;

const statements = readFileSync(
  new URL(
    "../prisma/migrations/20261111230000_iss13954_inbox_v2/migration.sql",
    import.meta.url
  ),
  "utf8"
).split(";");
function statement(fragment: string) {
  const matches = statements.filter((sql) => sql.includes(fragment));
  if (matches.length !== 1) {
    throw new Error(`Expected one DDL statement for ${fragment}`);
  }
  return matches[0];
}

describe("Inbox V2 migration", () => {
  it.each([
    [
      "20261111230001_iss13954_artifacts_owner_status_index",
      "status",
      "artifacts_org_assignee_status_updated_idx",
    ],
    [
      "20261111230002_iss13954_artifacts_owner_project_index",
      "project_id",
      "artifacts_org_assignee_project_updated_idx",
    ],
  ])(
    "builds %s concurrently as one standalone statement",
    (migration, column, index) => {
      const sql = readFileSync(
        new URL(
          `../prisma/migrations/${migration}/migration.sql`,
          import.meta.url
        ),
        "utf8"
      );
      const ddl = sql
        .replace(sqlLineComments, "")
        .split(";")
        .map((part) => part.trim())
        .filter(Boolean);
      expect(ddl).toHaveLength(1);
      expect(ddl[0]).toBe(
        `CREATE INDEX CONCURRENTLY "${index}" ON "artifacts"("organization_id", "assignee_id", "${column}", "updated_at" DESC)`
      );
      expect(ddl[0]).toContain(
        `ON "artifacts"("organization_id", "assignee_id", "${column}", "updated_at" DESC)`
      );
    }
  );
  it("indexes read and archived thread mentions with a standalone concurrent build", () => {
    const sql = readFileSync(
      new URL(
        "../prisma/migrations/20261111230003_iss13954_notifications_org_thread_index/migration.sql",
        import.meta.url
      ),
      "utf8"
    );
    expect(
      sql
        .replace(sqlLineComments, "")
        .split(";")
        .map((part) => part.trim())
        .filter(Boolean)
    ).toEqual([
      'CREATE INDEX CONCURRENTLY "notifications_org_thread_idx" ON "notifications"("organization_id", "thread_id")',
    ]);
  });
  it("indexes comment deletion cleanup with a standalone concurrent build", () => {
    const sql = readFileSync(
      new URL(
        "../prisma/migrations/20261111230004_iss13954_notifications_org_comment_index/migration.sql",
        import.meta.url
      ),
      "utf8"
    );
    expect(
      sql
        .replace(sqlLineComments, "")
        .split(";")
        .map((part) => part.trim())
        .filter(Boolean)
    ).toEqual([
      'CREATE INDEX CONCURRENTLY "notifications_org_comment_idx" ON "notifications"("organization_id", "comment_id")',
    ]);
  });
  it("enforces device-less delivery identity, not merely device identity", () => {
    expect(
      statement(
        'CREATE UNIQUE INDEX IF NOT EXISTS "notification_deliveries_notification_id_channel_device_id_key"'
      )
    ).toContain(
      '("notification_id", "channel", "device_id") NULLS NOT DISTINCT'
    );
  });
  it("indexes pending deliveries and unread inbox rows with their actual predicates", () => {
    expect(
      statement(
        'CREATE INDEX IF NOT EXISTS "notification_deliveries_pending_idx"'
      )
    ).toContain(`WHERE (status = 'pending'::"NotificationDeliveryStatus")`);
    expect(
      statement('CREATE INDEX IF NOT EXISTS "notifications_unread_idx"')
    ).toContain("WHERE ((read_at IS NULL) AND (archived_at IS NULL))");
  });
  it("stores references and delivery state without notification content", () => {
    const table = statement('CREATE TABLE "notification_deliveries"');
    for (const field of ['"payload"', '"snippet"', '"title"', '"message"']) {
      expect(table).not.toContain(field);
    }
    expect(table).toContain('"device_id" UUID');
    expect(table).not.toContain('"device_id" UUID NOT NULL');
  });
  it("cascades notification and device deletion to delivery rows", () => {
    expect(
      statement('ADD CONSTRAINT "notification_deliveries_notification_id_fkey"')
    ).toContain('REFERENCES "notifications"("id") ON DELETE CASCADE');
    expect(
      statement('ADD CONSTRAINT "notification_deliveries_device_id_fkey"')
    ).toContain('REFERENCES "notification_devices"("id") ON DELETE CASCADE');
  });
});
