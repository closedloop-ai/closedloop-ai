import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { lastActivityContract } from "@/__tests__/support/stored-values/last-activity-contract";
import { pullRequestAndChangesContract } from "@/__tests__/support/stored-values/pull-request-and-changes-contract";
import { renderStoredValueAuditSql } from "@/__tests__/support/stored-values/render-audit";
import { repositoryAuthorityContract } from "@/__tests__/support/stored-values/repository-authority-contract";
import { verifiedPublicationContract } from "@/__tests__/support/stored-values/verified-publication-contract";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { resolveStoredValueMarks } from "@/app/stored-values/drain-resolve";
import { registeredStoredValueKeys } from "@/app/stored-values/registry";
import { StoredValueKey } from "@/app/stored-values/stored-value-types";

const organizations = createCommittedTestOrganizationTracker();

type AuditRow = {
  value: string;
  checked: number;
  pending: number;
  parked: number;
  mismatches: number;
  sampleIds: string[];
  hasPendingAge: boolean;
};

async function runAudit(
  organizationIds: readonly string[]
): Promise<Map<string, AuditRow[]>> {
  const rows = await withDb((db) =>
    db.$queryRaw<(AuditRow & { organizationId: string })[]>(Prisma.sql`
      SELECT audit.organization_id::text AS "organizationId",
             audit.value_key AS value,
             audit.checked::int AS checked,
             audit.pending::int AS pending,
             audit.parked::int AS parked,
             audit.settled_mismatches::int AS mismatches,
             COALESCE(audit.sample_ids, ARRAY[]::text[]) AS "sampleIds",
             audit.oldest_pending_age IS NOT NULL AS "hasPendingAge"
      FROM (${Prisma.raw(renderStoredValueAuditSql())}) audit
      WHERE audit.organization_id = ANY (${[...organizationIds]}::uuid[])
      ORDER BY audit.organization_id, audit.value_key
    `)
  );
  const byOrganization = new Map<string, AuditRow[]>();
  for (const { organizationId, ...row } of rows) {
    byOrganization.set(organizationId, [
      ...(byOrganization.get(organizationId) ?? []),
      row,
    ]);
  }
  return byOrganization;
}

function rowOf(rows: readonly AuditRow[] | undefined, value: string) {
  return rows?.find((row) => row.value === value);
}

describe.skipIf(!keys().DATABASE_URL)("ISS-13964 stored-value audit", () => {
  afterEach(() => organizations.cleanup());

  it("reports no settled mismatch once drained, a tampered column as a mismatch, a pending Branch as pending, and a parked one as a mismatch", async () => {
    const organizationIds: string[] = [];
    for (const contract of [
      verifiedPublicationContract(organizations),
      repositoryAuthorityContract(organizations),
      pullRequestAndChangesContract(organizations),
      lastActivityContract(organizations),
    ]) {
      organizationIds.push(await contract.seedFixture());
    }
    await drainUntilQuiescent();

    const settled = await runAudit(organizationIds);
    expect([...settled.keys()].sort()).toEqual([...organizationIds].sort());
    for (const rows of settled.values()) {
      expect(rows.map((row) => row.value)).toEqual(
        registeredStoredValueKeys().sort()
      );
      for (const row of rows) {
        expect(row).toEqual({
          value: row.value,
          checked: rows[0]?.checked,
          pending: 0,
          parked: 0,
          mismatches: 0,
          sampleIds: [],
          hasPendingAge: false,
        });
        expect(row.checked).toBeGreaterThan(0);
      }
    }

    const [organizationId = ""] = organizationIds;
    const [tampered] = await withDb((db) =>
      db.$queryRaw<{ id: string }[]>(Prisma.sql`
        UPDATE branch_detail SET verified_publication = NOT verified_publication
        WHERE artifact_id = (
          SELECT artifact_id FROM branch_detail
          WHERE organization_id = ${organizationId}::uuid
          ORDER BY artifact_id LIMIT 1
        )
        RETURNING artifact_id::text AS id
      `)
    );
    const branchId = tampered?.id ?? "";

    const afterTamper = await runAudit(organizationIds);
    const mismatched = [...afterTamper.entries()].flatMap(([id, rows]) =>
      rows
        .filter(
          (row) => row.mismatches > 0 || row.pending > 0 || row.parked > 0
        )
        .map((row) => ({ id, ...row }))
    );
    expect(mismatched).toEqual([
      {
        id: organizationId,
        value: StoredValueKey.VerifiedPublication,
        checked: rowOf(
          settled.get(organizationId),
          StoredValueKey.VerifiedPublication
        )?.checked,
        pending: 0,
        parked: 0,
        mismatches: 1,
        sampleIds: [branchId],
        hasPendingAge: false,
      },
    ]);

    await withDb((db) =>
      db.$executeRaw(Prisma.sql`
        UPDATE branch_detail SET branch_name = branch_name || '-audited'
        WHERE artifact_id = ${branchId}::uuid
      `)
    );
    const pendingByMark = rowOf(
      (await runAudit(organizationIds)).get(organizationId),
      StoredValueKey.VerifiedPublication
    );
    expect(pendingByMark).toMatchObject({
      pending: 1,
      parked: 0,
      mismatches: 0,
      sampleIds: [],
      hasPendingAge: true,
    });

    await resolveStoredValueMarks({ valueKeys: registeredStoredValueKeys() });
    const pendingByQueue = rowOf(
      (await runAudit(organizationIds)).get(organizationId),
      StoredValueKey.VerifiedPublication
    );
    expect(pendingByQueue).toEqual(pendingByMark);

    expect(await setQueueRowParked(branchId, true)).toBe(1);
    expect(
      rowOf(
        (await runAudit(organizationIds)).get(organizationId),
        StoredValueKey.VerifiedPublication
      )
    ).toMatchObject({
      pending: 0,
      parked: 1,
      mismatches: 1,
      sampleIds: [branchId],
      hasPendingAge: false,
    });
    expect(await setQueueRowParked(branchId, false)).toBe(1);

    await drainUntilQuiescent();
    expect(
      rowOf(
        (await runAudit(organizationIds)).get(organizationId),
        StoredValueKey.VerifiedPublication
      )
    ).toMatchObject({ pending: 0, parked: 0, mismatches: 0, sampleIds: [] });
  });
});

function setQueueRowParked(branchId: string, parked: boolean): Promise<number> {
  return withDb((db) =>
    db.$executeRaw(Prisma.sql`
      UPDATE stored_value_queue
      SET parked_at = ${parked ? Prisma.sql`now()` : Prisma.sql`NULL`}
      WHERE value_key = ${StoredValueKey.VerifiedPublication}
        AND target_key = ${branchId}
    `)
  );
}
