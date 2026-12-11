import { DesktopReleaseAssetChannels } from "@repo/api/src/types/desktop-release";
import {
  getDesktopReleaseUpdaterZipAssetNameForAsset,
  isDesktopReleaseUpdaterBlockmapAssetName,
} from "@repo/api/src/types/desktop-release-blockmap";
import { isDesktopReleaseLinuxUpdaterAssetName } from "@repo/api/src/types/desktop-release-linux";
import { getElectronUpdaterAssetRedirectUrl } from "@repo/github/electron-release";
import { NextResponse } from "next/server";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { errorResponse, notFoundResponse } from "@/lib/route-utils";
import {
  consumeDesktopUpdaterRateLimit,
  DesktopUpdaterRateLimitRoute,
} from "../updater-abuse-control";
import { desktopUpdaterRateLimitResponse } from "../updater-rate-limit-response";
import {
  DesktopUpdaterPerInstallCacheControl,
  desktopUpdaterRingHeaders,
  desktopUpdaterRingService,
} from "../updater-ring-service";

type DesktopUpdaterAssetRouteContext = {
  params: Promise<{ assetName?: string }>;
};

async function handleGet(
  request: Request,
  context: DesktopUpdaterAssetRouteContext
): Promise<Response> {
  const { assetName } = await context.params;
  if (
    !(
      assetName &&
      (getDesktopReleaseUpdaterZipAssetNameForAsset(assetName) ||
        isDesktopReleaseLinuxUpdaterAssetName(assetName))
    )
  ) {
    return notFoundResponse("Desktop updater asset");
  }

  const rateLimit = consumeDesktopUpdaterRateLimit(request, {
    route: DesktopUpdaterRateLimitRoute.Asset,
    assetName,
  });
  if (!rateLimit.allowed) {
    return desktopUpdaterRateLimitResponse(rateLimit);
  }

  const ring = await desktopUpdaterRingService.resolveRing(request);

  try {
    const redirectUrl = await getElectronUpdaterAssetRedirectUrl(
      assetName,
      DesktopReleaseAssetChannels
    );
    if (redirectUrl === null) {
      return notFoundResponse("Desktop updater asset");
    }

    return NextResponse.redirect(redirectUrl, {
      status: 302,
      headers: {
        ...(ring.perInstall && {
          "Cache-Control": DesktopUpdaterPerInstallCacheControl,
        }),
        ...desktopUpdaterRingHeaders(ring),
      },
    });
  } catch (error) {
    if (isDesktopReleaseUpdaterBlockmapAssetName(assetName)) {
      return notFoundResponse("Desktop updater asset");
    }
    return errorResponse("Failed to resolve Desktop updater asset", error);
  }
}

export const GET = withRequestCompleted(handleGet);
