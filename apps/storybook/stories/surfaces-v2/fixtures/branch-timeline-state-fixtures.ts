import type { BranchTraceResponse } from "@repo/api/src/types/branch-trace";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import {
  partialSessionsTrace,
  sessionsPanelDetail,
} from "@repo/app/test/fixtures/sessions-timeline/panel-fixtures";
import {
  BRANCH_DETAIL_ID,
  branchDetailRoutes,
  branchTraceFixture,
} from "./branch-detail-fixtures";

const { items, ...traceState } = partialSessionsTrace;
const trace: BranchTraceResponse = {
  ...branchTraceFixture,
  items,
  traceState,
};

export const partialBranchTimelineRoutes: FixtureRoute[] = [
  {
    method: "GET",
    path: `/branches/${BRANCH_DETAIL_ID}/trace`,
    respond: () => trace,
  },
  ...branchDetailRoutes({
    ...sessionsPanelDetail,
    artifactId: BRANCH_DETAIL_ID,
    id: BRANCH_DETAIL_ID,
  }),
];
