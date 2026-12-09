import { Prisma } from "@repo/database";
import { vi } from "vitest";
import { decodePrLinkRows } from "./pr-link-writes.test-helpers";

export function branchBatchObserver(): {
  linkRow: ReturnType<typeof vi.fn>;
  pushRow: ReturnType<typeof vi.fn>;
  executeRaw: ReturnType<typeof vi.fn>;
} {
  const linkRow = vi.fn();
  const pushRow = vi.fn();
  const executeRaw = vi
    .fn()
    .mockImplementation(
      (query: Prisma.Sql | TemplateStringsArray, ...values: unknown[]) => {
        const sql = Array.isArray(query)
          ? Prisma.sql(query as TemplateStringsArray, ...values)
          : (query as Prisma.Sql);
        for (const row of decodePrLinkRows([query, ...values])) {
          linkRow(row);
        }
        if (sql.sql.includes("UPDATE branch_detail AS branch")) {
          const [pushSource, _updatedAt, ids, dates, organizationId] =
            sql.values as [string, Date, string[], string[], string];
          ids.forEach((artifactId, index) => {
            pushRow({
              organizationId,
              artifactId,
              firstPushedAt: new Date(dates[index]),
              pushSource,
            });
          });
        }
        return Promise.resolve(0);
      }
    );
  return { linkRow, pushRow, executeRaw };
}
