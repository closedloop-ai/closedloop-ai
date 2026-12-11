import { MessageRejected, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { vercelOidcRoleCredentials } from "@repo/aws/credentials";
import {
  boundedRequestHandler,
  CONTROL_PLANE_BOUNDS,
} from "@repo/aws/request-handler";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keys } from "../keys";
import { type EmailMessage, EmailSendOutcome, sendEmail } from "../send";

const ses = vi.hoisted(() => ({ construct: vi.fn(), send: vi.fn() }));

vi.mock("../keys", () => ({ keys: vi.fn() }));
vi.mock("@repo/aws/credentials", () => ({
  vercelOidcRoleCredentials: vi.fn(
    (roleArn: string, requestHandler: unknown) => ({ roleArn, requestHandler })
  ),
}));
vi.mock("@aws-sdk/client-sesv2", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@aws-sdk/client-sesv2")>()),
  SESv2Client: class {
    readonly config: unknown;
    constructor(config: unknown) {
      this.config = config;
      ses.construct(config);
    }
    send = (command: unknown) => ses.send(command, this.config);
  },
}));

const message: EmailMessage = {
  to: "inbox@example.test",
  subject: "Analytical Engines - Ada Lovelace",
  text: "message: Hello",
  replyTo: "sender@example.test",
};
const env = {
  CONTACT_EMAIL_ROLE_ARN: "arn:aws:iam::123456789012:role/contact-email",
  CONTACT_EMAIL_FROM: "contact-form@example.test",
  CONTACT_EMAIL_AWS_REGION: "us-east-1",
};

const sentInput = () => {
  const [call, ...extraCalls] = ses.send.mock.calls;
  const command: unknown = call?.[0];
  if (extraCalls.length > 0 || !(command instanceof SendEmailCommand)) {
    throw new Error("expected exactly one SendEmailCommand");
  }
  return command.input;
};

describe("sendEmail", () => {
  beforeEach(() => {
    vi.mocked(keys).mockReturnValue(env);
  });
  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("sends through SES as the configured role, from the configured sender, to the recipient with reply-to set", async () => {
    ses.send.mockResolvedValueOnce({ MessageId: "message-1" });

    const result = await sendEmail(message);

    expect(result).toEqual({ outcome: EmailSendOutcome.Sent });
    expect(ses.send).toHaveBeenCalledWith(
      expect.any(SendEmailCommand),
      clientConfig(env.CONTACT_EMAIL_ROLE_ARN, env.CONTACT_EMAIL_AWS_REGION)
    );
    expect(sentInput()).toEqual({
      FromEmailAddress: env.CONTACT_EMAIL_FROM,
      Destination: { ToAddresses: [message.to] },
      ReplyToAddresses: [message.replyTo],
      Content: {
        Simple: {
          Subject: { Data: message.subject, Charset: "UTF-8" },
          Body: { Text: { Data: message.text, Charset: "UTF-8" } },
        },
      },
    });
  });

  it("sends no reply-to address when the message has none", async () => {
    ses.send.mockResolvedValueOnce({ MessageId: "message-1" });

    await sendEmail({ ...message, replyTo: undefined });

    expect(sentInput().ReplyToAddresses).toBeUndefined();
  });

  it.each([
    "CONTACT_EMAIL_ROLE_ARN",
    "CONTACT_EMAIL_FROM",
    "CONTACT_EMAIL_AWS_REGION",
  ] as const)(
    "reports NotConfigured and builds no client when %s is unset",
    async (missing) => {
      vi.mocked(keys).mockReturnValue({ ...env, [missing]: undefined });

      expect(await sendEmail(message)).toEqual({
        outcome: EmailSendOutcome.NotConfigured,
      });
      expect(ses.construct).not.toHaveBeenCalled();
      expect(vercelOidcRoleCredentials).not.toHaveBeenCalled();
      expect(ses.send).not.toHaveBeenCalled();
    }
  );

  it("carries the SES error name on a Failed outcome and echoes no content", async () => {
    const consoleSpies = (["log", "info", "warn", "error"] as const).map(
      (method) => vi.spyOn(console, method)
    );
    const rejection = new MessageRejected({
      message: `Email address is not verified: ${message.replyTo}`,
      $metadata: {},
    });
    ses.send.mockRejectedValueOnce(rejection);

    const result = await sendEmail(message);

    expect(result).toEqual({
      outcome: EmailSendOutcome.Failed,
      errorCode: "MessageRejected",
    });
    const serialized = JSON.stringify(result);
    for (const content of [
      rejection.message,
      message.subject,
      message.text,
      message.replyTo,
    ]) {
      expect(serialized).not.toContain(content);
    }
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });

  it("carries the thrown exception's name instead of throwing when the env cannot be read", async () => {
    vi.mocked(keys).mockImplementationOnce(() => {
      throw new RangeError("invalid env");
    });

    expect(await sendEmail(message)).toEqual({
      outcome: EmailSendOutcome.Failed,
      errorCode: "RangeError",
    });
  });

  it.each([
    { label: "a thrown string", thrown: "boom" },
    { label: "a thrown null", thrown: null },
    { label: "a thrown object with a non-string name", thrown: { name: 42 } },
  ])("reports Failed with no errorCode for $label", async ({ thrown }) => {
    ses.send.mockRejectedValueOnce(thrown);

    expect(await sendEmail(message)).toEqual({
      outcome: EmailSendOutcome.Failed,
      errorCode: undefined,
    });
  });

  it("carries the name of a thrown non-Error object that has a string name", async () => {
    ses.send.mockRejectedValueOnce({ name: "TooManyRequestsException" });

    expect(await sendEmail(message)).toEqual({
      outcome: EmailSendOutcome.Failed,
      errorCode: "TooManyRequestsException",
    });
  });

  it("builds one client and credentials provider per role and region, and rebuilds when either changes", async () => {
    const roleArn = "arn:aws:iam::123456789012:role/contact-email-cache";
    const otherRoleArn = "arn:aws:iam::123456789012:role/contact-email-other";
    const otherRegion = "us-west-2";
    const sendAs = (role: string, region: string) => {
      vi.mocked(keys).mockReturnValue({
        ...env,
        CONTACT_EMAIL_ROLE_ARN: role,
        CONTACT_EMAIL_AWS_REGION: region,
      });
      return sendEmail(message);
    };

    await sendAs(roleArn, env.CONTACT_EMAIL_AWS_REGION);
    await sendAs(roleArn, env.CONTACT_EMAIL_AWS_REGION);
    expect(ses.construct).toHaveBeenCalledTimes(1);
    expect(vercelOidcRoleCredentials).toHaveBeenCalledTimes(1);

    await sendAs(roleArn, otherRegion);
    expect(ses.construct).toHaveBeenCalledTimes(2);
    expect(vercelOidcRoleCredentials).toHaveBeenCalledTimes(2);

    await sendAs(otherRoleArn, otherRegion);
    expect(ses.construct).toHaveBeenCalledTimes(3);
    expect(vercelOidcRoleCredentials).toHaveBeenCalledTimes(3);

    expect(ses.send.mock.calls.map(([, config]) => config)).toEqual([
      clientConfig(roleArn, env.CONTACT_EMAIL_AWS_REGION),
      clientConfig(roleArn, env.CONTACT_EMAIL_AWS_REGION),
      clientConfig(roleArn, otherRegion),
      clientConfig(otherRoleArn, otherRegion),
    ]);
  });
});

const clientConfig = (roleArn: string, region: string) => {
  const requestHandler = boundedRequestHandler(CONTROL_PLANE_BOUNDS);
  return { region, credentials: { roleArn, requestHandler }, requestHandler };
};
