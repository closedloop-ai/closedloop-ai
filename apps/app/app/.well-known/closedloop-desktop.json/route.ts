import { NextResponse } from "next/server";
import { resolveApiOrigin } from "@/lib/api-origin";

const DESKTOP_ONBOARDING_PROTOCOL_VERSION = "1";
const INSTALLED_DESKTOP_RELAY_ORIGIN = "https://relay.closedloop.ai";

export function GET(request: Request) {
  const apiOrigin = resolveApiOrigin({
    nextUrl: new URL(request.url),
  });

  return NextResponse.json(
    {
      apiOrigin,
      relayOrigin: INSTALLED_DESKTOP_RELAY_ORIGIN,
      onboardingProtocolVersion: DESKTOP_ONBOARDING_PROTOCOL_VERSION,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
