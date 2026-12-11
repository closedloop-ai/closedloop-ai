import { describe, expect, it } from "vitest";
import { renderSql } from "@/__tests__/support/branches/branch-read-service.test-helpers";
import {
  branchHasCloudEligibility,
  cloudBranchMetricDenominatorEligibilitySetSql,
  cloudBranchProductEligibilitySetSql,
  cloudBranchProductEligibilitySql,
} from "./branch-stored-gate-sql";

const STORED_GATE =
  "(b.has_wrote_session AND b.verified_publication AND b.repository_authority_eligible)";

describe("stored Product gate (ISS-13964, AC-009)", () => {
  it("is the three stored values and reads no input table", () => {
    expect(renderSql(cloudBranchProductEligibilitySql())).toBe(STORED_GATE);
    expect(renderSql(cloudBranchProductEligibilitySetSql())).toBe(STORED_GATE);
  });

  it("carries the publication value the collapsed cohort scan relies on", () => {
    expect(
      renderSql(cloudBranchMetricDenominatorEligibilitySetSql())
    ).toContain("b.verified_publication");
  });

  it("scopes the by-id twin to one organization's Branch and the stored gate", async () => {
    let captured: unknown;
    const eligible = await branchHasCloudEligibility(
      {
        $queryRaw: <T>(query: unknown) => {
          captured = query;
          return Promise.resolve([
            { id: "22222222-2222-4222-8222-222222222222" },
          ] as T);
        },
      },
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222"
    );

    const sql = renderSql(captured);
    expect(eligible).toBe(true);
    expect(sql).toContain("INNER JOIN branch_detail b ON b.artifact_id = a.id");
    expect(sql).toContain("a.organization_id = ");
    expect(sql).toContain(`AND ${STORED_GATE}`);
  });
});
