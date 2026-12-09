import {
  CONTACT_FORM_FIELD_ORDER,
  type ContactFormSubmission,
  contactFormSubmissionSchema,
} from "@repo/app/marketing/contact/lib/contact-form-schema";
import { EmailSendOutcome, sendEmail } from "@repo/email/send";
import { log } from "@repo/observability/log";
import { after } from "next/server";

export const CONTACT_RECIPIENT = "info@closedloop.ai";

const LINE_BREAKS = /[\r\n]+/g;
const JSON_CONTENT_TYPE = /^application\/json(?:;.*)?$/i;

export const POST = async (request: Request): Promise<Response> => {
  if (!JSON_CONTENT_TYPE.test(request.headers.get("content-type") ?? "")) {
    return new Response(null, { status: 415 });
  }

  const body: unknown = await request.json().catch(() => null);
  const parsed = contactFormSubmissionSchema.safeParse(
    engineerCountAsText(body)
  );
  if (!parsed.success) {
    return new Response(null, { status: 400 });
  }

  const { outcome, errorCode } = await sendEmail({
    to: CONTACT_RECIPIENT,
    replyTo: parsed.data.email,
    subject: subjectFor(parsed.data),
    text: bodyFor(parsed.data),
  });

  if (outcome === EmailSendOutcome.Sent) {
    return new Response(null, { status: 204 });
  }
  log.error("contact_send_undelivered", {
    status: "error",
    outcome,
    errorCode,
  });
  after(() => log.flush());
  return new Response(null, { status: 502 });
};

const engineerCountAsText = (body: unknown): unknown => {
  if (
    typeof body === "object" &&
    body !== null &&
    "engineerCount" in body &&
    typeof body.engineerCount === "number"
  ) {
    return { ...body, engineerCount: String(body.engineerCount) };
  }
  return body;
};

const subjectFor = ({
  company,
  firstName,
  lastName,
}: ContactFormSubmission): string =>
  `${company} - ${firstName} ${lastName}`.replace(LINE_BREAKS, " ");

const bodyFor = (submission: ContactFormSubmission): string =>
  CONTACT_FORM_FIELD_ORDER.map(
    (field) => `${field}: ${submission[field]}`
  ).join("\n");
