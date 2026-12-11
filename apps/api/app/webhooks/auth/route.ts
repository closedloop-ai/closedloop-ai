import { analytics } from "@repo/analytics/server";
import type { WebhookEvent } from "@repo/auth/server";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { Webhook } from "svix";
import { env } from "@/env";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import {
  CLERK_WEBHOOK_MAX_BYTES,
  readVerifiableWebhookBody,
} from "../webhook-body";
import {
  handleOrganizationCreated,
  handleOrganizationDeleted,
  handleOrganizationMembershipCreated,
  handleOrganizationMembershipDeleted,
  handleOrganizationMembershipUpdated,
  handleOrganizationUpdated,
  handleUserCreated,
  handleUserDeleted,
  handleUserUpdated,
} from "./auth-hooks";

export const POST = withRequestCompleted(handleClerkWebhook);

async function handleClerkWebhook(request: Request): Promise<Response> {
  if (!env.CLERK_WEBHOOK_SECRET) {
    return NextResponse.json({ message: "Not configured", ok: false });
  }

  let dispatched = false;

  try {
    const headerPayload = await headers();
    const svixId = headerPayload.get("svix-id");
    const svixTimestamp = headerPayload.get("svix-timestamp");
    const svixSignature = headerPayload.get("svix-signature");

    if (!(svixId && svixTimestamp && svixSignature)) {
      return new Response("Error occured -- no svix headers", {
        status: 400,
      });
    }

    const { body, response: oversized } = await readVerifiableWebhookBody(
      request,
      CLERK_WEBHOOK_MAX_BYTES
    );
    if (oversized) {
      return oversized;
    }

    const webhook = new Webhook(env.CLERK_WEBHOOK_SECRET);

    let event: WebhookEvent | undefined;

    try {
      event = webhook.verify(body, {
        "svix-id": svixId,
        "svix-timestamp": svixTimestamp,
        "svix-signature": svixSignature,
      }) as WebhookEvent;
    } catch (error) {
      log.error("[webhook/auth] Error verifying webhook", { error });
      return new Response("Error occured", {
        status: 400,
      });
    }

    const { id } = event.data;
    const eventType = event.type;

    log.info("[webhook/auth] Webhook", { eventType, id });

    let response: Response = new Response("", { status: 201 });

    dispatched = true;

    switch (eventType) {
      case "user.created": {
        response = await handleUserCreated(event.data);
        break;
      }
      case "user.updated": {
        response = await handleUserUpdated(event.data);
        break;
      }
      case "user.deleted": {
        response = await handleUserDeleted(event.data);
        break;
      }
      case "organization.created": {
        response = await handleOrganizationCreated(event.data);
        break;
      }
      case "organization.updated": {
        response = await handleOrganizationUpdated(event.data);
        break;
      }
      case "organization.deleted": {
        response = await handleOrganizationDeleted(event.data);
        break;
      }
      case "organizationMembership.created": {
        response = await handleOrganizationMembershipCreated(event.data);
        break;
      }
      case "organizationMembership.updated": {
        response = handleOrganizationMembershipUpdated(event.data);
        break;
      }
      case "organizationMembership.deleted": {
        response = await handleOrganizationMembershipDeleted(event.data);
        break;
      }
      default: {
        return response;
      }
    }

    await shutdownAnalytics();

    return response;
  } catch (error) {
    log.error("[webhook/auth] Unhandled error processing webhook", {
      error: parseError(error),
    });
    if (dispatched) {
      await shutdownAnalytics();
    }
    return NextResponse.json(
      { message: "Something went wrong", ok: false },
      { status: 500 }
    );
  }
}

async function shutdownAnalytics(): Promise<void> {
  try {
    await analytics.shutdown();
  } catch (error) {
    log.error("[webhook/auth] analytics shutdown failed", {
      error: parseError(error),
    });
  }
}
