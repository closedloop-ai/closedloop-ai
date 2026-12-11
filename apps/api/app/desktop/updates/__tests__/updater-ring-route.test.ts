import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getElectronUpdaterAssetRedirectUrl: vi.fn(),
  getLatestElectronUpdaterFeed: vi.fn(),
  findUnique: vi.fn(),
  logDebug: vi.fn(),
  logWarn: vi.fn(),
  env: {} as {
    DESKTOP_INTERNAL_RING_TARGETS?: string;
    DESKTOP_INTERNAL_RING_ORGANIZATIONS?: string;
  },
}));

vi.mock("@repo/github/electron-release", () => ({
  getElectronUpdaterAssetRedirectUrl: mocks.getElectronUpdaterAssetRedirectUrl,
  getLatestElectronUpdaterFeed: mocks.getLatestElectronUpdaterFeed,
}));

vi.mock("@repo/database", () => ({
  withDb: (
    fn: (db: {
      computeTarget: { findUnique: typeof mocks.findUnique };
    }) => unknown
  ) => fn({ computeTarget: { findUnique: mocks.findUnique } }),
}));

vi.mock("@repo/observability/error", () => ({
  parseError: (error: unknown) =>
    error instanceof Error ? error.message : String(error),
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    debug: mocks.logDebug,
    error: vi.fn(),
    flush: vi.fn(() => Promise.resolve()),
    info: vi.fn(),
    warn: mocks.logWarn,
  },
}));

vi.mock("@/env", () => ({ env: mocks.env }));

import { GET as assetGET } from "../[assetName]/route";
import {
  DesktopUpdaterFeedCacheControl,
  GET as feedGET,
} from "../latest-mac.yml/route";
import {
  DesktopUpdaterRateLimitLimit,
  resetDesktopUpdaterRateLimiterForTests,
} from "../updater-abuse-control";
import { resetDesktopUpdaterRingCacheForTests } from "../updater-ring-service";

const COMPUTE_TARGET_ID_HEADER = "x-desktop-compute-target-id";
const RING_HEADER = "x-desktop-ring";
const PER_INSTALL_CACHE_CONTROL = "private, max-age=60";
const CANDIDATE_CHANNEL = "desktop-candidate";
const PROMOTED_CHANNEL = "desktop-latest";
const SHARED_CACHE_CONTROL = "public, s-maxage=60, stale-while-revalidate=300";

const COMPUTE_TARGET_ID = "01a06a86-56fa-7213-ae2d-3f5fe0932ec5";
const INTERNAL_ORGANIZATION_ID = "0190f6a1-5b2c-7d3e-8f40-6a7b8c9d0e1f";
const CUSTOMER_ORGANIZATION_ID = "019c24db-ffff-7000-8000-ea275fb27470";
const VERSION = "0.15.115";
const ZIP_ASSET = `Closedloop-${VERSION}-universal-mac.zip`;
const FEED_TEXT = `version: ${VERSION}\npath: ${ZIP_ASSET}\n`;
const SIGNED_REDIRECT_URL =
  "https://objects.githubusercontent.com/github-production-release-asset/1?X-Amz-Signature=abc";

function feedRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(
    "https://api.closedloop.ai/desktop/updates/latest-mac.yml",
    { headers, method: "GET" }
  );
}

function assetRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(
    `https://api.closedloop.ai/desktop/updates/${ZIP_ASSET}`,
    { headers, method: "GET" }
  );
}

function assetContext() {
  return { params: Promise.resolve({ assetName: ZIP_ASSET }) };
}

function attributedHeaders(): Record<string, string> {
  return { [COMPUTE_TARGET_ID_HEADER]: COMPUTE_TARGET_ID };
}

beforeEach(() => {
  resetDesktopUpdaterRateLimiterForTests();
  resetDesktopUpdaterRingCacheForTests();
  mocks.getLatestElectronUpdaterFeed.mockResolvedValue(FEED_TEXT);
  mocks.getElectronUpdaterAssetRedirectUrl.mockResolvedValue(
    SIGNED_REDIRECT_URL
  );
  mocks.findUnique.mockResolvedValue({
    organizationId: CUSTOMER_ORGANIZATION_ID,
  });
  mocks.env.DESKTOP_INTERNAL_RING_TARGETS = undefined;
  mocks.env.DESKTOP_INTERNAL_RING_ORGANIZATIONS = undefined;
});

afterEach(() => {
  vi.clearAllMocks();
  resetDesktopUpdaterRateLimiterForTests();
  resetDesktopUpdaterRingCacheForTests();
});

describe("GET /desktop/updates/latest-mac.yml ring answer", () => {
  it("answers a ringed request with the internal ring and a private cache policy", async () => {
    mocks.env.DESKTOP_INTERNAL_RING_ORGANIZATIONS = INTERNAL_ORGANIZATION_ID;
    mocks.findUnique.mockResolvedValue({
      organizationId: INTERNAL_ORGANIZATION_ID,
    });

    const response = await feedGET(feedRequest(attributedHeaders()));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(FEED_TEXT);
    expect(response.headers.get(RING_HEADER)).toBe("internal");
    expect(response.headers.get("cache-control")).toBe(
      PER_INSTALL_CACHE_CONTROL
    );
  });

  it("keeps a ringed general answer per-install rather than shared-cached", async () => {
    const response = await feedGET(feedRequest(attributedHeaders()));

    expect(response.headers.get(RING_HEADER)).toBe("general");
    expect(response.headers.get("cache-control")).toBe(
      PER_INSTALL_CACHE_CONTROL
    );
  });

  it("leaves an unattributed request on the shared-cache policy, reading no row", async () => {
    const response = await feedGET(feedRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(SHARED_CACHE_CONTROL);
    expect(response.headers.get("cache-control")).toBe(
      DesktopUpdaterFeedCacheControl
    );
    expect(response.headers.get(RING_HEADER)).toBe("general");
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });

  it("declares the compute-target header in Vary so a shared cache cannot cross rings", async () => {
    const response = await feedGET(feedRequest());

    expect(response.headers.get("vary")).toBe(COMPUTE_TARGET_ID_HEADER);
  });

  it("logs the resolved ring and whether the request was attributed", async () => {
    mocks.env.DESKTOP_INTERNAL_RING_ORGANIZATIONS = INTERNAL_ORGANIZATION_ID;
    mocks.findUnique.mockResolvedValue({
      organizationId: INTERNAL_ORGANIZATION_ID,
    });

    await feedGET(feedRequest(attributedHeaders()));

    expect(mocks.logDebug).toHaveBeenCalledWith(expect.any(String), {
      ring: "internal",
      perInstall: true,
    });
  });

  it("distinguishes an unattributed general answer from an attributed one", async () => {
    await feedGET(feedRequest());
    await feedGET(feedRequest(attributedHeaders()));

    expect(mocks.logDebug.mock.calls.map((call) => call[1])).toEqual([
      { ring: "general", perInstall: false },
      { ring: "general", perInstall: true },
    ]);
  });

  it("never logs the attested id, on the lookup-failure path or the served path", async () => {
    mocks.findUnique.mockRejectedValue(new Error("pool exhausted"));

    const response = await feedGET(feedRequest(attributedHeaders()));

    expect(response.status).toBe(200);
    expect(response.headers.get(RING_HEADER)).toBe("general");
    const logged = JSON.stringify([
      ...mocks.logWarn.mock.calls,
      ...mocks.logDebug.mock.calls,
    ]);
    expect(logged).not.toContain(COMPUTE_TARGET_ID);
  });

  it("still rate limits a ringed request, before resolving a ring or fetching a feed", async () => {
    const ringed = feedRequest({
      ...attributedHeaders(),
      "x-forwarded-for": "203.0.113.10",
    });
    for (
      let index = 0;
      index < DesktopUpdaterRateLimitLimit.FeedClient;
      index += 1
    ) {
      await feedGET(ringed);
    }
    mocks.findUnique.mockClear();
    mocks.getLatestElectronUpdaterFeed.mockClear();

    const response = await feedGET(ringed);

    expect(response.status).toBe(429);
    expect(response.headers.get(RING_HEADER)).toBeNull();
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.getLatestElectronUpdaterFeed).not.toHaveBeenCalled();
  });
});

describe("GET /desktop/updates/[assetName] ring answer", () => {
  it("answers a ringed asset request with the ring and a private cache policy", async () => {
    mocks.env.DESKTOP_INTERNAL_RING_TARGETS = COMPUTE_TARGET_ID;

    const response = await assetGET(
      assetRequest(attributedHeaders()),
      assetContext()
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(SIGNED_REDIRECT_URL);
    expect(response.headers.get(RING_HEADER)).toBe("internal");
    expect(response.headers.get("cache-control")).toBe(
      PER_INSTALL_CACHE_CONTROL
    );
  });

  it("leaves an unattributed asset request with the cache headers it has today", async () => {
    const response = await assetGET(assetRequest(), assetContext());

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(SIGNED_REDIRECT_URL);
    expect(response.headers.get(RING_HEADER)).toBe("general");
    expect(response.headers.get("cache-control")).toBeNull();
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });

  it("still rate limits a ringed asset request before resolving a ring", async () => {
    const ringed = assetRequest({
      ...attributedHeaders(),
      "x-forwarded-for": "203.0.113.20",
    });
    for (
      let index = 0;
      index < DesktopUpdaterRateLimitLimit.AssetClientResource;
      index += 1
    ) {
      await assetGET(ringed, assetContext());
    }
    mocks.findUnique.mockClear();
    mocks.getElectronUpdaterAssetRedirectUrl.mockClear();

    const response = await assetGET(ringed, assetContext());

    expect(response.status).toBe(429);
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.getElectronUpdaterAssetRedirectUrl).not.toHaveBeenCalled();
  });
});

describe("updater channel selection by ring", () => {
  function internalRing(): void {
    mocks.env.DESKTOP_INTERNAL_RING_ORGANIZATIONS = INTERNAL_ORGANIZATION_ID;
    mocks.findUnique.mockResolvedValue({
      organizationId: INTERNAL_ORGANIZATION_ID,
    });
  }

  it("prefers the candidate channel for an internal-ring install, promoted as fallback", async () => {
    internalRing();

    const response = await feedGET(feedRequest(attributedHeaders()));

    expect(response.headers.get(RING_HEADER)).toBe("internal");
    expect(mocks.getLatestElectronUpdaterFeed).toHaveBeenCalledWith([
      CANDIDATE_CHANNEL,
      PROMOTED_CHANNEL,
    ]);
  });

  it("fetches the promoted channel's feed for a general-ring install", async () => {
    const response = await feedGET(feedRequest(attributedHeaders()));

    expect(response.headers.get(RING_HEADER)).toBe("general");
    expect(mocks.getLatestElectronUpdaterFeed).toHaveBeenCalledWith([
      PROMOTED_CHANNEL,
    ]);
  });

  it("offers an unattributed install the promoted channel and nothing else", async () => {
    await feedGET(feedRequest());

    expect(mocks.getLatestElectronUpdaterFeed).toHaveBeenCalledWith([
      PROMOTED_CHANNEL,
    ]);
  });

  function candidateOnlyAsset(): void {
    mocks.getElectronUpdaterAssetRedirectUrl.mockImplementation(
      (_assetName: string, channels: readonly string[]) =>
        Promise.resolve(
          channels.includes(CANDIDATE_CHANNEL) ? SIGNED_REDIRECT_URL : null
        )
    );
  }

  it("serves a candidate-only asset to the unattributed download the desktop actually sends", async () => {
    candidateOnlyAsset();

    const response = await assetGET(assetRequest(), assetContext());

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(SIGNED_REDIRECT_URL);
  });

  it("resolves an asset against both channels, promoted first, whatever the ring", async () => {
    internalRing();

    await assetGET(assetRequest(attributedHeaders()), assetContext());
    await assetGET(assetRequest(), assetContext());

    expect(mocks.getElectronUpdaterAssetRedirectUrl.mock.calls).toEqual([
      [ZIP_ASSET, [PROMOTED_CHANNEL, CANDIDATE_CHANNEL]],
      [ZIP_ASSET, [PROMOTED_CHANNEL, CANDIDATE_CHANNEL]],
    ]);
  });

  it("still never offers a general-ring install a candidate feed", async () => {
    await assetGET(assetRequest(), assetContext());
    await feedGET(feedRequest(attributedHeaders()));

    expect(mocks.getLatestElectronUpdaterFeed).toHaveBeenCalledWith([
      PROMOTED_CHANNEL,
    ]);
  });
});
