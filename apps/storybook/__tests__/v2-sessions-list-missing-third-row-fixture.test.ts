import { describe, expect, it, vi } from "vitest";
import type * as SessionsListFixtures from "../stories/surfaces-v2/fixtures/sessions-list-fixtures";

vi.mock("../stories/surfaces-v2/fixtures/sessions-list-fixtures", async () => {
  const actual = await vi.importActual<typeof SessionsListFixtures>(
    "../stories/surfaces-v2/fixtures/sessions-list-fixtures"
  );
  return {
    ...actual,
    sessionsListRowsFixture: actual.sessionsListRowsFixture.slice(0, 2),
  };
});

const CASE_TIMEOUT_MS = 60_000;

describe("Sessions list story module", () => {
  it(
    "refuses to load when the fixture has no third row",
    async () => {
      await expect(
        import("../stories/surfaces-v2/v2-sessions-list.stories")
      ).rejects.toThrow("Expected a third Sessions fixture row");
    },
    CASE_TIMEOUT_MS
  );
});
