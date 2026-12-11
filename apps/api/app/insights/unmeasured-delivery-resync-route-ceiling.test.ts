import { describe, expect, it } from "vitest";
import { POST_CONNECT_SYNC_LEASE_MS } from "@/app/integrations/github/post-connect-sync-service";
import { maxDuration as deliveryMaxDuration } from "./delivery/route";
import { UNMEASURED_DELIVERY_RESYNC_LEASE_MS } from "./unmeasured-delivery-resync";

const MS_PER_SECOND = 1000;

describe("the Delivery route declares the ceiling its resync lane runs under", () => {
  it("runs for exactly the resync gate's own lease", () => {
    expect(deliveryMaxDuration * MS_PER_SECOND).toBe(
      UNMEASURED_DELIVERY_RESYNC_LEASE_MS
    );
  });

  it("also covers the inner post-connect chain it reuses", () => {
    expect(deliveryMaxDuration * MS_PER_SECOND).toBeGreaterThanOrEqual(
      POST_CONNECT_SYNC_LEASE_MS
    );
  });
});
