import { withDb } from "@repo/database";
import { afterAll } from "vitest";

afterAll(async () => {
  await withDb(
    (db) => db.$executeRaw`
      DELETE FROM stored_value_marks mark
      WHERE mark.organization_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM organizations org WHERE org.id = mark.organization_id
        )
    `
  );
});
