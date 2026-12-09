import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule();
});

import {
  getMockWithDb,
  mockWithDbCall,
} from "../../__tests__/utils/db-helpers";
import { sessionDisplayedStatusService } from "./session-displayed-status-service";

const organizationId = "33333333-3333-7333-8333-333333333333";
const sessionId = "77777777-7777-7777-8777-777777777777";
const NOW = new Date("2026-06-11T12:00:00.000Z");

describe("sessionDisplayedStatusService.findByIds (ISS-10364)", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
  });

  it("resolves an empty map for an empty id list", async () => {
    const result = await sessionDisplayedStatusService.findByIds(
      organizationId,
      []
    );

    expect(result.size).toBe(0);
  });

  it("resolves an empty map for real ids, without reading the database", async () => {
    const result = await sessionDisplayedStatusService.findByIds(
      organizationId,
      [sessionId],
      NOW
    );

    expect(result.size).toBe(0);
    expect(getMockWithDb()).not.toHaveBeenCalled();
    expect(mockDb.artifact.findMany).not.toHaveBeenCalled();
  });
});

function createMockDb() {
  return {
    artifact: {
      findMany: vi.fn(),
    },
  };
}
