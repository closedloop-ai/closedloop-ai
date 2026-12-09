import type { ContactFormSubmission } from "@repo/app/marketing/contact/lib/contact-form-schema";
import { EmailSendOutcome } from "@repo/email/send";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendEmail = vi.hoisted(() => vi.fn());
const logError = vi.hoisted(() => vi.fn());
const logFlush = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const after = vi.hoisted(() => vi.fn<(task: () => unknown) => void>());
vi.mock("@repo/observability/log", () => ({
  log: { error: logError, flush: logFlush },
}));
vi.mock("next/server", () => ({ after }));
vi.mock("@repo/email/send", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/email/send")>()),
  sendEmail,
}));

const { CONTACT_RECIPIENT, POST } = await import("@/app/api/contact/route");

const LINE_BREAK = /[\r\n]/;

const valid = {
  firstName: "Ada",
  lastName: "Lovelace",
  email: "ada@example.test",
  company: "Analytical Engines",
  engineerCount: "12",
  message: "Hello",
};

const post = (body: unknown, contentType = "application/json") =>
  POST(
    new Request("https://web.test/api/contact", {
      method: "POST",
      headers: { "content-type": contentType },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );

describe("POST /api/contact", () => {
  beforeEach(() => {
    sendEmail.mockResolvedValue({ outcome: EmailSendOutcome.Sent });
  });
  afterEach(() => {
    logError.mockReset();
    logFlush.mockClear();
    after.mockReset();
    sendEmail.mockReset();
  });

  it("sends every field to the operator-supplied recipient with reply-to set", async () => {
    const response = await post(valid);

    expect(response.status).toBe(204);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const sent = sendEmail.mock.calls[0]?.[0];
    expect(sent).toMatchObject({
      to: CONTACT_RECIPIENT,
      replyTo: valid.email,
    });
    for (const value of Object.values(valid)) {
      expect(sent.text).toContain(value);
    }
  });

  it("accepts the parsed submission ContactForm hands to onSubmit, where engineerCount is a number", async () => {
    const submission: ContactFormSubmission = {
      ...valid,
      engineerCount: 12,
    };

    expect((await post(submission)).status).toBe(204);
    expect(sendEmail.mock.calls[0]?.[0].text).toContain("engineerCount: 12");
  });

  it.each([
    ["a non-JSON body", "not json"],
    ["a missing field", { ...valid, message: "" }],
    ["a malformed email", { ...valid, email: "nope" }],
    ["a fractional engineer count", { ...valid, engineerCount: "3.5" }],
  ])("rejects %s with 400 and sends nothing", async (_name, body) => {
    const response = await post(body);

    expect(response.status).toBe(400);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it.each([["text/plain"], ["text/plain;charset=UTF-8"], [""]])(
    "rejects a %s content-type with 415 and sends nothing",
    async (contentType) => {
      const response = await post(valid, contentType);

      expect(response.status).toBe(415);
      expect(sendEmail).not.toHaveBeenCalled();
    }
  );

  it("accepts a JSON content-type with a charset parameter", async () => {
    const response = await post(valid, "application/json; charset=utf-8");

    expect(response.status).toBe(204);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it.each([EmailSendOutcome.NotConfigured, EmailSendOutcome.Failed])(
    "answers 502 when the send outcome is %s",
    async (outcome) => {
      sendEmail.mockResolvedValue({ outcome });

      expect((await post(valid)).status).toBe(502);
      expect(logError).toHaveBeenCalledWith(
        "contact_send_undelivered",
        expect.objectContaining({ outcome })
      );
    }
  );

  it("logs the error code from a failed send outcome", async () => {
    sendEmail.mockResolvedValue({
      outcome: EmailSendOutcome.Failed,
      errorCode: "validation_error",
    });

    await post(valid);

    expect(logError).toHaveBeenCalledWith(
      "contact_send_undelivered",
      expect.objectContaining({ errorCode: "validation_error" })
    );
  });

  it("flushes the undelivered log after the 502 response", async () => {
    sendEmail.mockResolvedValue({ outcome: EmailSendOutcome.Failed });

    expect((await post(valid)).status).toBe(502);
    expect(after).toHaveBeenCalledTimes(1);
    expect(logFlush).not.toHaveBeenCalled();

    await after.mock.calls[0]?.[0]();

    expect(logFlush).toHaveBeenCalledTimes(1);
  });

  it("schedules no flush when the send is delivered", async () => {
    expect((await post(valid)).status).toBe(204);
    expect(after).not.toHaveBeenCalled();
  });

  it("keeps line breaks out of the subject", async () => {
    await post({ ...valid, company: "Evil\r\nBcc: x@example.test" });

    expect(sendEmail.mock.calls[0]?.[0].subject).not.toMatch(LINE_BREAK);
  });
});
