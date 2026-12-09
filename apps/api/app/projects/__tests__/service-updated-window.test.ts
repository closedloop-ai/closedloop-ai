import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));

vi.mock("@/lib/slug-generator", () => ({
  generateSlug: vi.fn().mockResolvedValue("PRO-1"),
}));

vi.mock("@/app/search/search-index-service", () => ({
  searchIndexService: {
    indexAfterCommit: vi.fn(),
    removeAfterCommit: vi.fn(),
  },
}));

import { withDb } from "@repo/database";
import { sourceVisibleProjectWhere } from "@/lib/github/source-access";
import { projectsService } from "../service";

const mockWithDb = withDb as unknown as Mock;
const TEAM_ID = "team-1";
const ORG_ID = "org-1";
const NOW = new Date("2026-11-18T12:00:00.000Z");
const SEVEN_DAYS_BEFORE_NOW = new Date("2026-11-11T12:00:00.000Z");

let findMany: Mock;

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  findMany = vi.fn().mockResolvedValue([]);
  mockWithDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback({ project: { findMany } })
  );
});

describe("projectsService list reads, updated window (ISS-14412)", () => {
  it("bounds a team read to projects updated within the window", async () => {
    await projectsService.findByTeam(TEAM_ID, ORG_ID, {
      updatedWithinDays: 7,
    });

    expect(findMany.mock.calls[0]?.[0].where).toEqual({
      organizationId: ORG_ID,
      AND: [sourceVisibleProjectWhere(ORG_ID)],
      teams: { some: { teamId: TEAM_ID } },
      updatedAt: { gte: SEVEN_DAYS_BEFORE_NOW },
    });
  });

  it("bounds an organization read the same way", async () => {
    await projectsService.findByOrganization(ORG_ID, {
      updatedWithinDays: 7,
    });

    expect(findMany.mock.calls[0]?.[0].where).toEqual({
      organizationId: ORG_ID,
      AND: [sourceVisibleProjectWhere(ORG_ID)],
      updatedAt: { gte: SEVEN_DAYS_BEFORE_NOW },
    });
  });

  it("adds no updatedAt bound when no window is asked for", async () => {
    await projectsService.findByTeam(TEAM_ID, ORG_ID);

    expect(findMany.mock.calls[0]?.[0].where).not.toHaveProperty("updatedAt");
  });
});
