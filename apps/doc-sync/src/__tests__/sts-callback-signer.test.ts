import { verifyStsCallerIdentity } from "@repo/http-service/sts-caller-identity";
import {
  fakeSts,
  STS_FIXTURE_CREDENTIALS,
  STS_FIXTURE_REGION,
  STS_FIXTURE_ROLE_ARN,
} from "@repo/http-service/test-support/sts-fixture";
import { DOC_SYNC_CALLBACK_AUDIENCE } from "@repo/realtime-contract/doc-sync-internal";
import { StsCallerHeader } from "@repo/realtime-contract/sts-caller";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stsCallbackSigner } from "../callbacks/change-callbacks";

const BODY_SHA256 = "a".repeat(64);

beforeEach(() => {
  vi.stubEnv("AWS_PROFILE", undefined);
  vi.stubEnv("AWS_ACCESS_KEY_ID", STS_FIXTURE_CREDENTIALS.accessKeyId);
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", STS_FIXTURE_CREDENTIALS.secretAccessKey);
  vi.stubEnv("AWS_SESSION_TOKEN", STS_FIXTURE_CREDENTIALS.sessionToken);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("stsCallbackSigner", () => {
  it("signs the callback audience and the body hash it returns, with the task's credentials", async () => {
    const headers = await stsCallbackSigner(STS_FIXTURE_REGION)(BODY_SHA256);
    const url = new URL(headers[StsCallerHeader.StsUrl] ?? "");

    expect(headers[StsCallerHeader.Audience]).toBe(DOC_SYNC_CALLBACK_AUDIENCE);
    expect(headers[StsCallerHeader.BodySha256]).toBe(BODY_SHA256);
    expect(url.searchParams.get("X-Amz-SignedHeaders")?.split(";")).toEqual([
      "host",
      StsCallerHeader.Audience,
      StsCallerHeader.BodySha256,
    ]);
  });

  it("makes a presign the API's replay of that body accepts, and of another body refuses", async () => {
    const headers = await stsCallbackSigner(STS_FIXTURE_REGION)(BODY_SHA256);
    const replay = (bodySha256: string) =>
      verifyStsCallerIdentity(
        headers[StsCallerHeader.StsUrl],
        {
          [StsCallerHeader.Audience]: DOC_SYNC_CALLBACK_AUDIENCE,
          [StsCallerHeader.BodySha256]: bodySha256,
        },
        { allowedRoleArns: [STS_FIXTURE_ROLE_ARN], fetch: fakeSts() }
      );

    expect(await replay(BODY_SHA256)).toEqual({ ok: true });
    expect((await replay("b".repeat(64))).ok).toBe(false);
  });
});
