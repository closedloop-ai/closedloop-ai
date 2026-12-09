import { type NextRequest, NextResponse } from "next/server";
import {
  applyDesktopAuthorizeRunCookieUpdate,
  consumeDesktopAuthorizeRunCookie,
} from "@/lib/desktop-authorize-run";

export function DELETE(request: NextRequest): NextResponse {
  const response = new NextResponse(null, { status: NO_CONTENT_STATUS });
  applyDesktopAuthorizeRunCookieUpdate(
    response,
    consumeDesktopAuthorizeRunCookie(request, Date.now())
  );
  return response;
}

const NO_CONTENT_STATUS = 204;
