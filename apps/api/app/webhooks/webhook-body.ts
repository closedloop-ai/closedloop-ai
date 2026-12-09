import { NextResponse } from "next/server";
import {
  logRequestBodyOverCap,
  readCappedRequestText,
} from "@/lib/route-utils";

export const GITHUB_WEBHOOK_MAX_BYTES = 4_718_592;

export const CLERK_WEBHOOK_MAX_BYTES = 1_048_576;

export const SLACK_WEBHOOK_MAX_BYTES = 262_144;

export type WebhookErrorBody = { message: string; ok: false };

export type WebhookBodyResult =
  | { body: string; response: null }
  | { body: null; response: NextResponse<WebhookErrorBody> };

export async function readVerifiableWebhookBody(
  request: Request,
  maxBytes: number
): Promise<WebhookBodyResult> {
  const result = await readCappedRequestText(request, maxBytes);
  if (!result.ok) {
    logRequestBodyOverCap(request, maxBytes);
    return {
      body: null,
      response: NextResponse.json(
        { message: "Request body too large", ok: false },
        { status: 413 }
      ),
    };
  }
  return { body: result.value, response: null };
}
