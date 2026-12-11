import { headers } from "next/headers";
import type { NextResponse } from "next/server";
import {
  GITHUB_WEBHOOK_MAX_BYTES,
  readVerifiableWebhookBody,
  type WebhookErrorBody,
} from "../webhook-body";

export function isGitHubConfigured(): boolean {
  return Boolean(
    process.env.GITHUB_APP_ID &&
      process.env.GITHUB_APP_PRIVATE_KEY &&
      process.env.GITHUB_APP_WEBHOOK_SECRET
  );
}

export type ValidatedGitHubWebhookRequest =
  | {
      oversized: NextResponse<WebhookErrorBody>;
      body?: undefined;
    }
  | {
      oversized: null;
      body: string;
      deliveryId: string | null;
      eventType: string | null;
      observedAt: Date;
      signature: string | null;
    };

export async function validateRequest(
  request: Request
): Promise<ValidatedGitHubWebhookRequest> {
  const observedAt = new Date();
  const { body, response } = await readVerifiableWebhookBody(
    request,
    GITHUB_WEBHOOK_MAX_BYTES
  );
  if (response) {
    return { oversized: response };
  }

  const headerPayload = await headers();
  const signature = headerPayload.get("x-hub-signature-256");
  const eventType = headerPayload.get("x-github-event");
  const deliveryId = headerPayload.get("x-github-delivery");

  return {
    body,
    deliveryId,
    eventType,
    observedAt,
    oversized: null,
    signature,
  };
}
