import {
  AuditAction,
  AuditActorType,
  AuditObjectType,
} from "@repo/api/src/types/audit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockWithDb, mockTx } = vi.hoisted(() => ({
  mockWithDb: vi.fn(),
  mockTx: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: Object.assign(mockWithDb, { tx: mockTx }),
  Prisma: { sql: (...args: unknown[]) => args },
}));

import { auditLedgerService } from "../audit-ledger-service";

const ORG_ID = "11111111-1111-4111-8111-111111111111";

const EXPECTED_APPEND_TX_OPTIONS = { maxWait: 5000, timeout: 30_000 };

const appendInput = {
  organizationId: ORG_ID,
  action: AuditAction.ApiKeyMinted,
  actorType: AuditActorType.System,
  actorId: null,
  objectType: AuditObjectType.ApiKey,
  objectId: "key-1",
  detail: {},
};

describe("audit append transaction bounds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTx.mockResolvedValue({ seq: "1", hash: "h" });
  });

  it("append pins 30s timeout / 5s maxWait on the append transaction", async () => {
    await auditLedgerService.append(appendInput);

    expect(mockTx).toHaveBeenCalledTimes(1);
    expect(mockTx.mock.calls[0][1]).toEqual(EXPECTED_APPEND_TX_OPTIONS);
  });

  it("appendClaimingOutbox pins 30s timeout / 5s maxWait on the claim+append transaction", async () => {
    await auditLedgerService.appendClaimingOutbox("outbox-1", appendInput, 10);

    expect(mockTx).toHaveBeenCalledTimes(1);
    expect(mockTx.mock.calls[0][1]).toEqual(EXPECTED_APPEND_TX_OPTIONS);
  });
});
