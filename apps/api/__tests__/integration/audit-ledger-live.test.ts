import {
  AUDIT_GENESIS_PREV_HASH,
  AuditAction,
  AuditActorType,
  AuditObjectType,
} from "@repo/api/src/types/audit";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  drainAuditOutbox,
  emitAuditEvent,
  MAX_DRAIN_ATTEMPTS,
} from "@/app/audit/audit-emit-service";
import { auditLedgerService } from "@/app/audit/audit-ledger-service";
import { createTestOrganization } from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

describe.skipIf(!hasDatabase)(
  "audit ledger live integration (real Postgres)",
  () => {
    let orgId: string;
    let otherOrgId: string;

    beforeAll(async () => {
      orgId = await createTestOrganization();
      otherOrgId = await createTestOrganization();
    });

    afterAll(async () => {
      await withDb.tx(async (tx) => {
        await tx.organization.delete({ where: { id: orgId } });
        await tx.organization.delete({ where: { id: otherOrgId } });
      });
    });

    it("assigns gap-free, monotonic seq under concurrent appends (single-writer)", async () => {
      const concurrentOrg = await createTestOrganization();
      try {
        const N = 25;
        const heads = await Promise.all(
          Array.from({ length: N }, (_, i) =>
            auditLedgerService.append({
              organizationId: concurrentOrg,
              action: AuditAction.DocumentStatusChanged,
              actorType: AuditActorType.System,
              actorId: null,
              objectType: AuditObjectType.Document,
              objectId: `doc-${i}`,
              detail: { i },
            })
          )
        );

        const seqs = heads.map((h) => Number(h.seq)).sort((a, b) => a - b);
        expect(seqs).toEqual(Array.from({ length: N }, (_, i) => i + 1));

        const verify = await auditLedgerService.verifyChain(concurrentOrg);
        expect(verify).toEqual({ ok: true });
        const head = await auditLedgerService.readHead(concurrentOrg);
        expect(Number(head.seq)).toBe(N);
      } finally {
        await withDb((db) =>
          db.organization.delete({ where: { id: concurrentOrg } })
        );
      }
    });

    it("verifies each org's chain and count after concurrent appends", async () => {
      await Promise.all([
        ...Array.from({ length: 5 }, (_, i) =>
          auditLedgerService.append({
            organizationId: orgId,
            action: AuditAction.DocumentStatusChanged,
            actorType: AuditActorType.System,
            actorId: null,
            objectType: AuditObjectType.Document,
            objectId: `a-${i}`,
            detail: { i },
          })
        ),
        ...Array.from({ length: 5 }, (_, i) =>
          auditLedgerService.append({
            organizationId: otherOrgId,
            action: AuditAction.DocumentStatusChanged,
            actorType: AuditActorType.System,
            actorId: null,
            objectType: AuditObjectType.Document,
            objectId: `b-${i}`,
            detail: { i },
          })
        ),
      ]);

      expect(await auditLedgerService.verifyChain(orgId)).toEqual({ ok: true });
      expect(await auditLedgerService.verifyChain(otherOrgId)).toEqual({
        ok: true,
      });
      expect(Number((await auditLedgerService.readHead(orgId)).seq)).toBe(5);
      expect(Number((await auditLedgerService.readHead(otherOrgId)).seq)).toBe(
        5
      );
    });

    it("emit → drain records a verifiable ledger entry; re-drain is idempotent", async () => {
      const emitOrg = await createTestOrganization();
      try {
        const before = await auditLedgerService.readHead(emitOrg);
        expect(before).toEqual({ seq: "0", hash: AUDIT_GENESIS_PREV_HASH });

        await emitAuditEvent({
          organizationId: emitOrg,
          actor: { actorType: AuditActorType.User, actorId: null },
          action: AuditAction.ApiKeyMinted,
          objectType: AuditObjectType.ApiKey,
          objectId: "key-1",
          detail: { name: "ci" },
        });

        expect(Number((await auditLedgerService.readHead(emitOrg)).seq)).toBe(
          0
        );

        const first = await drainAuditOutbox();
        expect(first.appended).toBeGreaterThanOrEqual(1);

        const head = await auditLedgerService.readHead(emitOrg);
        expect(Number(head.seq)).toBe(1);
        expect(await auditLedgerService.verifyChain(emitOrg)).toEqual({
          ok: true,
        });

        await drainAuditOutbox();
        expect(Number((await auditLedgerService.readHead(emitOrg)).seq)).toBe(
          1
        );
        expect(await auditLedgerService.verifyChain(emitOrg)).toEqual({
          ok: true,
        });
      } finally {
        await withDb((db) =>
          db.organization.delete({ where: { id: emitOrg } })
        );
      }
    });

    it("drains a row one below the cap but parks a row at the cap", async () => {
      const capOrg = await createTestOrganization();
      try {
        const [belowCap, atCap] = await withDb((db) =>
          Promise.all([
            db.auditOutbox.create({
              data: {
                organizationId: capOrg,
                action: AuditAction.ApiKeyMinted,
                actorType: AuditActorType.System,
                actorId: null,
                objectType: AuditObjectType.ApiKey,
                objectId: "below-cap",
                detail: {},
                attempts: MAX_DRAIN_ATTEMPTS - 1,
              },
            }),
            db.auditOutbox.create({
              data: {
                organizationId: capOrg,
                action: AuditAction.ApiKeyMinted,
                actorType: AuditActorType.System,
                actorId: null,
                objectType: AuditObjectType.ApiKey,
                objectId: "at-cap",
                detail: {},
                attempts: MAX_DRAIN_ATTEMPTS,
              },
            }),
          ])
        );

        await drainAuditOutbox();

        const remaining = await withDb((db) =>
          db.auditOutbox.findMany({
            where: { organizationId: capOrg },
            select: { id: true },
          })
        );
        expect(remaining).toEqual([{ id: atCap.id }]);
        expect(Number((await auditLedgerService.readHead(capOrg)).seq)).toBe(1);
        expect(belowCap.id).not.toBe(atCap.id);
      } finally {
        await withDb((db) => db.organization.delete({ where: { id: capOrg } }));
      }
    });

    it("the claim re-checks the cap: a row pushed to the cap after the batch snapshot is never appended past it", async () => {
      const raceOrg = await createTestOrganization();
      try {
        const row = await withDb((db) =>
          db.auditOutbox.create({
            data: {
              organizationId: raceOrg,
              action: AuditAction.ApiKeyMinted,
              actorType: AuditActorType.System,
              actorId: null,
              objectType: AuditObjectType.ApiKey,
              objectId: "raced",
              detail: {},
              attempts: MAX_DRAIN_ATTEMPTS - 1,
            },
          })
        );

        await withDb((db) =>
          db.auditOutbox.updateMany({
            where: { id: row.id },
            data: { attempts: MAX_DRAIN_ATTEMPTS },
          })
        );

        const result = await auditLedgerService.appendClaimingOutbox(
          row.id,
          {
            organizationId: raceOrg,
            action: AuditAction.ApiKeyMinted,
            actorType: AuditActorType.System,
            actorId: null,
            objectType: AuditObjectType.ApiKey,
            objectId: "raced",
            detail: {},
          },
          MAX_DRAIN_ATTEMPTS
        );

        expect(result).toEqual({ claimed: false });
        expect(Number((await auditLedgerService.readHead(raceOrg)).seq)).toBe(
          0
        );
        const stillPending = await withDb((db) =>
          db.auditOutbox.findUnique({ where: { id: row.id } })
        );
        expect(stillPending?.attempts).toBe(MAX_DRAIN_ATTEMPTS);
      } finally {
        await withDb((db) =>
          db.organization.delete({ where: { id: raceOrg } })
        );
      }
    });
  }
);
