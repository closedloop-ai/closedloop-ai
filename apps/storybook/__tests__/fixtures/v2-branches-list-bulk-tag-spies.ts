import { type Mock, vi } from "vitest";

const SPIED_EXPORTS = [
  "addFixtureTag",
  "bulkTaggedIds",
  "bulkTagWrites",
  "deselectListRow",
  "expectListRowTagMembership",
  "failNextBulkTagWrite",
  "removeFixtureTag",
  "resetBulkTagFixture",
  "retryFixtureTag",
  "selectListRows",
] as const;

type SpiedExport = (typeof SPIED_EXPORTS)[number];

/**
 * The bulk-tag fixture module with every driver and reader replaced by a spy,
 * for `vi.mock`. The routes and tag stay real so the stories module still loads.
 */
export function withBulkTagSpies<Original extends object>(
  original: Original
): Original & Record<SpiedExport, Mock> {
  const spies = Object.fromEntries(
    SPIED_EXPORTS.map((name) => [name, vi.fn()])
  ) as Record<SpiedExport, Mock>;
  return { ...original, ...spies };
}
