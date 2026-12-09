import { withDb } from "@repo/database";
import {
  emitSessionFleetTotalOrgs,
  emitSessionFleetTotalSessions,
} from "@/lib/observability/fleet-metrics";
import { ACTIVE_ORGANIZATION_WHERE } from "./active-organization-where";

export type SessionFleetCounts = {
  totalSessionCount: number;
  totalOrgCount: number;
};

export async function sampleSessionFleetCounts(): Promise<SessionFleetCounts> {
  const [totalSessionCount, totalOrgCount] = await withDb((db) =>
    Promise.all([
      db.sessionDetail.count({
        where: {
          artifact: { is: { organization: { is: ACTIVE_ORGANIZATION_WHERE } } },
        },
      }),
      db.organization.count({ where: ACTIVE_ORGANIZATION_WHERE }),
    ])
  );

  emitSessionFleetTotalSessions(totalSessionCount);
  emitSessionFleetTotalOrgs(totalOrgCount);

  return { totalSessionCount, totalOrgCount };
}
