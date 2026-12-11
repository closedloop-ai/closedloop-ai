import { describe, expect, it } from "vitest";
import { buildLastSyncTargetWhere } from "./query-builder";
import type { AgentSessionScope } from "./records";

const scope: AgentSessionScope = { organizationId: "org-1" };
describe("buildLastSyncTargetWhere", () => {
  it("adds a team-membership predicate when teamId is filtered", () => {
    const where = buildLastSyncTargetWhere(scope, { teamId: "team-1" });
    expect(where.user).toEqual({
      is: { teamMemberships: { some: { teamId: "team-1" } } },
    });
  });
});
