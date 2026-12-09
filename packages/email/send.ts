import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { vercelOidcRoleCredentials } from "@repo/aws/credentials";
import {
  boundedRequestHandler,
  CONTROL_PLANE_BOUNDS,
} from "@repo/aws/request-handler";
import { keys } from "./keys";

export const EmailSendOutcome = {
  Sent: "sent",
  NotConfigured: "not_configured",
  Failed: "failed",
} as const;
export type EmailSendOutcome =
  (typeof EmailSendOutcome)[keyof typeof EmailSendOutcome];

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
};

export type EmailSendResult = {
  outcome: EmailSendOutcome;
  errorCode?: string;
};

export const sendEmail = async (
  message: EmailMessage
): Promise<EmailSendResult> => {
  try {
    const {
      CONTACT_EMAIL_ROLE_ARN: roleArn,
      CONTACT_EMAIL_FROM: from,
      CONTACT_EMAIL_AWS_REGION: region,
    } = keys();
    if (!(roleArn && from && region)) {
      return { outcome: EmailSendOutcome.NotConfigured };
    }
    await sesClient(roleArn, region).send(
      new SendEmailCommand({
        FromEmailAddress: from,
        Destination: { ToAddresses: [message.to] },
        ReplyToAddresses: message.replyTo ? [message.replyTo] : undefined,
        Content: {
          Simple: {
            Subject: { Data: message.subject, Charset: UTF_8 },
            Body: { Text: { Data: message.text, Charset: UTF_8 } },
          },
        },
      })
    );
    return { outcome: EmailSendOutcome.Sent };
  } catch (error) {
    return {
      outcome: EmailSendOutcome.Failed,
      errorCode: error instanceof Error ? error.name : errorCodeOf(error),
    };
  }
};

const UTF_8 = "UTF-8";

const errorCodeOf = (candidate: unknown): string | undefined => {
  if (
    typeof candidate === "object" &&
    candidate !== null &&
    "name" in candidate &&
    typeof candidate.name === "string"
  ) {
    return candidate.name;
  }
  return undefined;
};

let cachedClient:
  | { roleArn: string; region: string; client: SESv2Client }
  | undefined;

const sesClient = (roleArn: string, region: string): SESv2Client => {
  if (cachedClient?.roleArn !== roleArn || cachedClient.region !== region) {
    const requestHandler = boundedRequestHandler(CONTROL_PLANE_BOUNDS);
    cachedClient = {
      roleArn,
      region,
      client: new SESv2Client({
        region,
        credentials: vercelOidcRoleCredentials(roleArn, requestHandler),
        requestHandler,
      }),
    };
  }
  return cachedClient.client;
};
