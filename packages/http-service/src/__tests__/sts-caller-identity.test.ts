import {
  STS_CALLER_SIGNATURE_TTL_SECONDS,
  STS_GET_CALLER_IDENTITY_QUERY,
  StsCallerHeader,
} from "@repo/realtime-contract/sts-caller";
import { describe, expect, it, vi } from "vitest";
import {
  createStsCallerIdentitySigner,
  STS_CLOCK_SKEW_MS,
  STS_REPLAY_TIMEOUT_MS,
  StsCallerRefusal,
  verifyStsCallerIdentity,
} from "../sts-caller-identity";
import {
  fakeSts,
  STS_FIXTURE_CREDENTIALS,
  STS_FIXTURE_REGION,
  STS_FIXTURE_ROLE_ARN,
} from "../test-support/sts-fixture";

const SIGNED_AT = new Date("2026-10-22T10:00:00.000Z");
const VERIFIED_AT_MS = SIGNED_AT.getTime() + 1000;
const AUDIENCE = "service-internal";
const SIGNED = { [StsCallerHeader.Audience]: AUDIENCE };
const STS_HOSTNAME = `sts.${STS_FIXTURE_REGION}.amazonaws.com`;
const OTHER_ROLE_ARN =
  "arn:aws:iam::123456789012:role/ecs/example-stage-app-ecs-task";

function signer(region = STS_FIXTURE_REGION, now = () => SIGNED_AT) {
  return createStsCallerIdentitySigner({
    region,
    credentials: () => Promise.resolve(STS_FIXTURE_CREDENTIALS),
    now,
  });
}

async function presign(
  headers: Record<string, string> = SIGNED,
  region = STS_FIXTURE_REGION
): Promise<string> {
  const sent = await signer(region)(headers);
  return sent[StsCallerHeader.StsUrl] ?? "";
}

function edited(raw: string, edit: (url: URL) => void): string {
  const url = new URL(raw);
  edit(url);
  return url.toString();
}

describe("createStsCallerIdentitySigner", () => {
  it("presigns a regional STS GetCallerIdentity request that expires in 60 s", async () => {
    const url = new URL(await presign());

    expect(url.origin).toBe("https://sts.us-east-1.amazonaws.com");
    expect(url.pathname).toBe("/");
    expect(url.searchParams.get("Action")).toBe(
      STS_GET_CALLER_IDENTITY_QUERY.Action
    );
    expect(url.searchParams.get("Version")).toBe(
      STS_GET_CALLER_IDENTITY_QUERY.Version
    );
    expect(url.searchParams.get("X-Amz-Expires")).toBe(
      String(STS_CALLER_SIGNATURE_TTL_SECONDS)
    );
    expect(STS_CALLER_SIGNATURE_TTL_SECONDS).toBe(60);
    expect(url.searchParams.get("X-Amz-Date")).toBe("20261022T100000Z");
    expect(url.searchParams.get("X-Amz-Security-Token")).toBe(
      STS_FIXTURE_CREDENTIALS.sessionToken
    );
  });

  it("signs the headers it is given and returns them with the URL", async () => {
    const bodySha256 = "a".repeat(64);
    const sent = await signer()({
      ...SIGNED,
      [StsCallerHeader.BodySha256]: bodySha256,
    });
    const url = new URL(sent[StsCallerHeader.StsUrl] ?? "");

    expect(sent[StsCallerHeader.Audience]).toBe(AUDIENCE);
    expect(sent[StsCallerHeader.BodySha256]).toBe(bodySha256);
    expect(url.searchParams.get("X-Amz-SignedHeaders")?.split(";")).toEqual([
      "host",
      StsCallerHeader.Audience,
      StsCallerHeader.BodySha256,
    ]);
  });

  it("signs two presigns in the same second to different signatures, each of which STS admits (ISS-13122)", async () => {
    const first = await presign();
    const second = await presign();

    expect(new URL(second).searchParams.get("X-Amz-Signature")).not.toBe(
      new URL(first).searchParams.get("X-Amz-Signature")
    );
    for (const stsUrl of [first, second]) {
      expect(
        await verifyStsCallerIdentity(stsUrl, SIGNED, {
          allowedRoleArns: [STS_FIXTURE_ROLE_ARN],
          fetch: fakeSts(),
          now: () => VERIFIED_AT_MS,
        })
      ).toEqual({ ok: true });
    }
  });

  it("signs a different header value to a different signature", async () => {
    const first = new URL(await presign());
    const second = new URL(
      await presign({ [StsCallerHeader.Audience]: "another-service" })
    );

    expect(second.searchParams.get("X-Amz-Signature")).not.toBe(
      first.searchParams.get("X-Amz-Signature")
    );
  });
});

describe("verifyStsCallerIdentity", () => {
  const verify = (
    stsUrl: string | null | undefined,
    options: {
      allowedRoleArns?: readonly string[];
      stsHostname?: string;
      fetch?: typeof globalThis.fetch;
      signed?: Record<string, string>;
      now?: () => number;
    } = {}
  ) =>
    verifyStsCallerIdentity(stsUrl, options.signed ?? SIGNED, {
      allowedRoleArns: options.allowedRoleArns ?? [STS_FIXTURE_ROLE_ARN],
      stsHostname: options.stsHostname ?? STS_HOSTNAME,
      fetch: options.fetch,
      now: options.now ?? (() => VERIFIED_AT_MS),
    });

  it("admits a session of an allowed role, replaying only the signed headers to the pinned host", async () => {
    const sts = fakeSts();

    const verdict = await verify(await presign(), { fetch: sts });

    expect(verdict).toEqual({ ok: true });
    expect(sts).toHaveBeenCalledOnce();
    const [url, init] = sts.mock.calls[0] ?? [];
    expect(new URL(String(url)).hostname).toBe(STS_HOSTNAME);
    expect(init).toMatchObject({
      method: "GET",
      redirect: "error",
      headers: { accept: "application/json", ...SIGNED },
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(STS_REPLAY_TIMEOUT_MS).toBe(3000);
  });

  it("checks each allowed role on its own: a list of two admits either, and nothing else", async () => {
    const allowedRoleArns = [OTHER_ROLE_ARN, STS_FIXTURE_ROLE_ARN];
    const stsUrl = await presign();

    const listed = await verify(stsUrl, {
      allowedRoleArns,
      fetch: fakeSts(),
    });
    const unlisted = await verify(stsUrl, {
      allowedRoleArns: [OTHER_ROLE_ARN],
      fetch: fakeSts(),
    });

    expect(listed).toEqual({ ok: true });
    expect(unlisted).toEqual({ ok: false, reason: StsCallerRefusal.WrongRole });
  });

  it.each([
    [
      "a role whose name extends the allowed one",
      "arn:aws:sts::123456789012:assumed-role/example-stage-api-ecs-task-2/s",
    ],
    [
      "the allowed role in another account",
      "arn:aws:sts::210987654321:assumed-role/example-stage-api-ecs-task/s",
    ],
    [
      "an IAM user",
      "arn:aws:iam::123456789012:user/example-stage-api-ecs-task",
    ],
  ])("refuses %s as wrong_role", async (_label, callerArn) => {
    const verdict = await verify(await presign(), {
      fetch: fakeSts(callerArn),
    });

    expect(verdict).toEqual({ ok: false, reason: StsCallerRefusal.WrongRole });
  });

  it("refuses a presign whose signature covers another audience: STS refuses the replay", async () => {
    const forOtherService = await presign({
      [StsCallerHeader.Audience]: "another-service",
    });

    const verdict = await verify(forOtherService, { fetch: fakeSts() });

    expect(verdict).toEqual({ ok: false, reason: StsCallerRefusal.StsRefused });
  });

  it.each<[string, (raw: string) => string | null | undefined]>([
    ["no URL", () => undefined],
    ["a null URL", () => null],
    ["a value that is not a URL", () => "not a url"],
    ["plain http", (raw) => raw.replace("https:", "http:")],
    ["an explicit port", (raw) => edited(raw, (url) => (url.port = "8443"))],
    [
      "credentials in the URL",
      (raw) => edited(raw, (url) => (url.username = "user")),
    ],
    ["another path", (raw) => edited(raw, (url) => (url.pathname = "/x"))],
    [
      "another host",
      (raw) => edited(raw, (url) => (url.hostname = "sts.attacker.example")),
    ],
    [
      "an S3 bucket host that looks like STS",
      (raw) => edited(raw, (url) => (url.hostname = "sts.s3.amazonaws.com")),
    ],
    [
      "another region's STS while the host is pinned",
      (raw) =>
        edited(raw, (url) => (url.hostname = "sts.us-west-2.amazonaws.com")),
    ],
    [
      "another Action",
      (raw) =>
        edited(raw, (url) => url.searchParams.set("Action", "AssumeRole")),
    ],
    [
      "a second Action",
      (raw) =>
        edited(raw, (url) => url.searchParams.append("Action", "AssumeRole")),
    ],
    [
      "an expiry past 60 s",
      (raw) =>
        edited(raw, (url) =>
          url.searchParams.set(
            "X-Amz-Expires",
            String(STS_CALLER_SIGNATURE_TTL_SECONDS + 1)
          )
        ),
    ],
    [
      "a zero expiry",
      (raw) => edited(raw, (url) => url.searchParams.set("X-Amz-Expires", "0")),
    ],
    [
      "an audience left out of the signed headers",
      (raw) =>
        edited(raw, (url) =>
          url.searchParams.set("X-Amz-SignedHeaders", "host")
        ),
    ],
  ])(
    "refuses %s as invalid_sts_request without fetching",
    async (_label, mangle) => {
      const sts = fakeSts();

      const verdict = await verify(mangle(await presign()), { fetch: sts });

      expect(verdict).toEqual({
        ok: false,
        reason: StsCallerRefusal.InvalidStsRequest,
      });
      expect(sts).not.toHaveBeenCalled();
    }
  );

  it("admits any regional STS host when none is pinned, as the change callback does", async () => {
    const stsUrl = await presign(SIGNED, "us-west-2");

    const verdict = await verifyStsCallerIdentity(stsUrl, SIGNED, {
      allowedRoleArns: [STS_FIXTURE_ROLE_ARN],
      fetch: fakeSts(),
      now: () => VERIFIED_AT_MS,
    });

    expect(verdict).toEqual({ ok: true });
  });

  it("admits a presign until the instant it expires and refuses it from then on without fetching, since STS does not check (ISS-13122)", async () => {
    const stsUrl = await presign();
    const expiresAtMs =
      SIGNED_AT.getTime() + STS_CALLER_SIGNATURE_TTL_SECONDS * 1000;
    const sts = fakeSts();

    const last = await verify(stsUrl, {
      fetch: sts,
      now: () => expiresAtMs - 1,
    });
    const expired = await verify(stsUrl, {
      fetch: sts,
      now: () => expiresAtMs,
    });

    expect(last).toEqual({ ok: true });
    expect(expired).toEqual({
      ok: false,
      reason: StsCallerRefusal.InvalidStsRequest,
    });
    expect(sts).toHaveBeenCalledOnce();
  });

  it("admits a presign dated up to the clock-skew allowance ahead and refuses one dated later without fetching (ISS-13122)", async () => {
    const stsUrl = await presign();
    const sts = fakeSts();

    const withinSkew = await verify(stsUrl, {
      fetch: sts,
      now: () => SIGNED_AT.getTime() - STS_CLOCK_SKEW_MS,
    });
    const pastSkew = await verify(stsUrl, {
      fetch: sts,
      now: () => SIGNED_AT.getTime() - STS_CLOCK_SKEW_MS - 1,
    });

    expect(withinSkew).toEqual({ ok: true });
    expect(pastSkew).toEqual({
      ok: false,
      reason: StsCallerRefusal.InvalidStsRequest,
    });
    expect(sts).toHaveBeenCalledOnce();
  });

  it("is sts_unavailable when STS cannot be reached", async () => {
    const verdict = await verify(await presign(), {
      fetch: vi.fn(() => Promise.reject(new TypeError("fetch failed"))),
    });

    expect(verdict).toEqual({
      ok: false,
      reason: StsCallerRefusal.StsUnavailable,
    });
  });

  it.each([500, 503])(
    "is sts_unavailable when STS answers %i",
    async (status) => {
      const verdict = await verify(await presign(), {
        fetch: vi.fn(() =>
          Promise.resolve(new Response("<Error/>", { status }))
        ),
      });

      expect(verdict).toEqual({
        ok: false,
        reason: StsCallerRefusal.StsUnavailable,
      });
    }
  );

  it.each([
    ["a 403", () => new Response("<Error/>", { status: 403 })],
    ["a body that is not JSON", () => new Response("<xml/>", { status: 200 })],
    [
      "JSON with no ARN",
      () => Response.json({ GetCallerIdentityResponse: {} }),
    ],
  ])("is sts_refused for %s", async (_label, answer) => {
    const verdict = await verify(await presign(), {
      fetch: vi.fn(() => Promise.resolve(answer())),
    });

    expect(verdict).toEqual({ ok: false, reason: StsCallerRefusal.StsRefused });
  });
});
