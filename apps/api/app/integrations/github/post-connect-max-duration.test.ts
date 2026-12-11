import { describe, expect, it } from "vitest";
import { maxDuration as clerkLinkMaxDuration } from "./clerk-link/route";
import { POST_CONNECT_SYNC_LEASE_MS } from "./post-connect-sync-service";

const MS_PER_SECOND = 1000;

describe("post-connect sync lease matches its route's ceiling", () => {
  it("leases the gate for exactly the clerk-link route's maxDuration", () => {
    expect(clerkLinkMaxDuration * MS_PER_SECOND).toBe(
      POST_CONNECT_SYNC_LEASE_MS
    );
  });
});
