import {
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import { keys } from "@repo/database/keys";
import {
  bindParityGroupOwners,
  SESSION_LIST_PARITY_GROUP_CASES,
  SESSION_LIST_PARITY_GROUP_ROWS,
} from "@repo/lib/sessions/__tests__/session-list-parity-groups";
import { bindParityOwners } from "@repo/lib/sessions/__tests__/session-list-parity-model";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  type ParityCloudHost,
  seedParityHost,
} from "@/__tests__/support/agent-sessions/session-list-parity.test-helpers";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import type * as FeatureFlagIdentity from "@/lib/feature-flag-identity";
import { readSessionListKeysetGroups } from "./session-list-compiled-read";

const mocks = vi.hoisted(() => ({ flag: vi.fn() }));
vi.mock("@/lib/feature-flag-identity", async (importOriginal) => ({
  ...(await importOriginal<typeof FeatureFlagIdentity>()),
  isFeatureFlagEnabledForAnyIdentity: mocks.flag,
}));

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;
const LIMIT = 50;

const committedOrganizations = createCommittedTestOrganizationTracker();
let host: ParityCloudHost | undefined;

describeIfDb("Sessions grouped headers parity, cloud (ISS-14253)", () => {
  beforeAll(async () => {
    mocks.flag.mockResolvedValue(false);
    host = await seedParityHost(
      committedOrganizations,
      SESSION_LIST_PARITY_GROUP_ROWS
    );
  });

  afterAll(() => committedOrganizations.cleanup());

  it.each(SESSION_LIST_PARITY_GROUP_CASES)(
    "conforms: $name",
    async (groupCase) => {
      if (!host) {
        throw new Error("the grouped parity rows were not seeded");
      }
      const read = await readSessionListKeysetGroups(
        {
          pageMode: ListPageMode.Keyset,
          limit: LIMIT,
          listQuery: bindParityOwners(groupCase.expression, host.ownerIds),
          view: ListPageView.Groups,
          groupBy: groupCase.groupBy,
          ...(groupCase.secondaryGroupBy === undefined
            ? {}
            : { secondaryGroupBy: groupCase.secondaryGroupBy }),
        },
        { organizationId: host.organizationId }
      );
      if (!read.ok) {
        throw new Error(`refused: ${read.refused.code}`);
      }

      expect({ groups: read.body.groups, total: read.body.total }).toEqual({
        groups: bindParityGroupOwners(groupCase.expectedGroups, host.ownerIds),
        total: groupCase.expectedTotal,
      });
    }
  );
});
