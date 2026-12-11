import {
  DesktopReleaseUpdaterMetadataAssetName,
  desktopReleaseChannelsForRing,
} from "@repo/api/src/types/desktop-release";
import {
  type DesktopUpdaterMetadataAssetName,
  getLatestElectronUpdaterFeed,
} from "@repo/github/electron-release";
import { log } from "@repo/observability/log";
import { NextResponse } from "next/server";
import { errorResponse, notFoundResponse } from "@/lib/route-utils";
import {
  consumeDesktopUpdaterRateLimit,
  DesktopUpdaterRateLimitRoute,
} from "./updater-abuse-control";
import { desktopUpdaterRateLimitResponse } from "./updater-rate-limit-response";
import {
  DesktopUpdaterPerInstallCacheControl,
  type DesktopUpdaterRingResolution,
  desktopUpdaterRingHeaders,
  desktopUpdaterRingService,
} from "./updater-ring-service";

export async function getDesktopUpdaterFeed(
  request: Request,
  metadataAssetName: DesktopUpdaterMetadataAssetName = DesktopReleaseUpdaterMetadataAssetName
): Promise<Response> {
  const rateLimit = consumeDesktopUpdaterRateLimit(request, {
    route: DesktopUpdaterRateLimitRoute.Feed,
  });
  if (!rateLimit.allowed) {
    return desktopUpdaterRateLimitResponse(rateLimit);
  }

  const ring = await desktopUpdaterRingService.resolveRing(request);

  log.debug("[desktop/updates] Resolved updater feed ring", {
    ring: ring.ring,
    perInstall: ring.perInstall,
  });

  try {
    const channels = desktopReleaseChannelsForRing(ring.ring);
    const feedText =
      metadataAssetName === DesktopReleaseUpdaterMetadataAssetName
        ? await getLatestElectronUpdaterFeed(channels)
        : await getLatestElectronUpdaterFeed(channels, metadataAssetName);
    if (feedText === null) {
      return notFoundResponse("Desktop updater feed");
    }

    return new NextResponse(feedText, {
      status: 200,
      headers: {
        "Cache-Control": desktopUpdaterFeedCacheControl(ring),
        "Content-Type": "application/x-yaml; charset=utf-8",
        ...desktopUpdaterRingHeaders(ring),
      },
    });
  } catch (error) {
    return errorResponse("Failed to fetch Desktop updater feed", error);
  }
}

export const DesktopUpdaterFeedCacheControl =
  "public, s-maxage=60, stale-while-revalidate=300";

function desktopUpdaterFeedCacheControl(
  resolution: DesktopUpdaterRingResolution
): string {
  return resolution.perInstall
    ? DesktopUpdaterPerInstallCacheControl
    : DesktopUpdaterFeedCacheControl;
}
