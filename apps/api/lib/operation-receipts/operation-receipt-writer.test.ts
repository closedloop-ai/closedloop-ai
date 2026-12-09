import { randomUUID } from "node:crypto";
import {
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type CapturedSql = { strings: readonly string[]; values: unknown[] };

const captured: CapturedSql[] = [];

vi.mock("@repo/database", () => ({
  Prisma: {
    sql: (strings: readonly string[], ...values: unknown[]): CapturedSql => ({
      strings,
      values,
    }),
  },
  withDb: (
    fn: (db: { $executeRaw: (sql: CapturedSql) => number }) => unknown
  ) =>
    fn({
      $executeRaw: (sql: CapturedSql) => {
        captured.push(sql);
        return 1;
      },
    }),
}));

import type { OperationReceiptRequest } from "./operation-receipt-request";
import { recordRejectedOperationReceipt } from "./operation-receipt-writer";

describe("recordRejectedOperationReceipt", () => {
  it("stores the status code the route answered with", async () => {
    const sql = await writeRejection(404);

    expect(sql.strings.join("?")).toContain('"rejected_status_code"');
    expect(sql.values.at(-1)).toBe(404);
  });

  it("distinguishes one 4xx from another", async () => {
    expect((await writeRejection(400)).values.at(-1)).toBe(400);
    expect((await writeRejection(429)).values.at(-1)).toBe(429);
  });

  it("binds null when no status code is given", async () => {
    expect((await writeRejection(undefined)).values.at(-1)).toBeNull();
  });

  it("writes nothing for an api-source request, which carries no call id", async () => {
    const before = captured.length;

    await recordRejectedOperationReceipt({
      request: { ...receiptRequest(), source: OperationSource.Api },
      operationKind: OperationKind.Attach,
      statusCode: 400,
    });

    expect(captured.length).toBe(before);
  });
});

async function writeRejection(
  statusCode: number | undefined
): Promise<CapturedSql> {
  const before = captured.length;
  await recordRejectedOperationReceipt({
    request: receiptRequest(),
    operationKind: OperationKind.Attach,
    ...(statusCode === undefined ? {} : { statusCode }),
  });
  const sql = captured.at(-1);
  if (!sql || captured.length === before) {
    throw new Error("recordRejectedOperationReceipt issued no statement");
  }
  return sql;
}

function receiptRequest(): OperationReceiptRequest {
  return {
    organizationId: randomUUID(),
    principalUserId: randomUUID(),
    source: OperationSource.Mcp,
    clientCallId: "exec-rejection",
    requestedAt: new Date(),
    route: "/documents/[id]/attachments",
  };
}
