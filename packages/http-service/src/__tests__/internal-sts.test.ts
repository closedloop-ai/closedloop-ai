import { DOC_SYNC_INTERNAL_STS_AUDIENCE } from "@repo/realtime-contract/doc-sync-internal";
import { StsCallerHeader } from "@repo/realtime-contract/sts-caller";
import { describe, expect, it, vi } from "vitest";
import {
  createInternalStsVerifier,
  InternalStsRefusal,
  internalStsConfigFromEnv,
  type StsReplayCache,
} from "../internal-sts";
import {
  amzDateMs,
  STS_CLOCK_SKEW_MS,
  StsCallerRefusal,
} from "../sts-caller-identity";
import {
  fakeSts,
  rememberingStsReplayCache,
  STS_FIXTURE_REGION,
  STS_FIXTURE_ROLE_ARN,
  stsFixtureSigned,
} from "../test-support/sts-fixture";

const PREFIX = "SERVICE_INTERNAL_STS";
const KEY = `${PREFIX}_ROLE_ARNS`;
const OTHER_ROLE_ARN = "arn:aws:iam::123456789012:role/other-task";
const AUDIENCE = "service-internal";

describe("internalStsConfigFromEnv", () => {
  it("is undefined while the allow-list is unset, AWS_REGION or not", () => {
    expect(internalStsConfigFromEnv({}, PREFIX)).toEqual({
      success: true,
      data: undefined,
    });
    expect(
      internalStsConfigFromEnv({ AWS_REGION: STS_FIXTURE_REGION }, PREFIX).data
    ).toBeUndefined();
  });

  it("reads each listed role, trimmed, with the region", () => {
    const parsed = internalStsConfigFromEnv(
      {
        [KEY]: ` ${STS_FIXTURE_ROLE_ARN} ,${OTHER_ROLE_ARN}`,
        AWS_REGION: STS_FIXTURE_REGION,
      },
      PREFIX
    );

    expect(parsed.data).toEqual({
      allowedRoleArns: [STS_FIXTURE_ROLE_ARN, OTHER_ROLE_ARN],
      region: STS_FIXTURE_REGION,
    });
  });

  it.each([
    ["a user ARN", "arn:aws:iam::123456789012:user/api"],
    ["a role ARN with a trailing slash", `${STS_FIXTURE_ROLE_ARN}/`],
    ["an empty entry", `${STS_FIXTURE_ROLE_ARN},`],
    ["a blank value", " "],
  ])("refuses %s, naming the key and never the value", (_label, value) => {
    const parsed = internalStsConfigFromEnv(
      { [KEY]: value, AWS_REGION: STS_FIXTURE_REGION },
      PREFIX
    );

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([[KEY]]);
    expect(JSON.stringify(parsed.error?.issues)).not.toContain("arn:aws");
  });

  it.each([
    ["unset", undefined],
    ["not a region", "us-east-1.evil.example/x"],
  ])(
    "refuses an AWS_REGION that is %s while the allow-list is set",
    (_label, region) => {
      const parsed = internalStsConfigFromEnv(
        { [KEY]: STS_FIXTURE_ROLE_ARN, AWS_REGION: region },
        PREFIX
      );

      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([
        ["AWS_REGION"],
      ]);
    }
  );
});

describe("createInternalStsVerifier", () => {
  const config = {
    allowedRoleArns: [STS_FIXTURE_ROLE_ARN],
    region: STS_FIXTURE_REGION,
  };

  async function presign(audience: string, region = STS_FIXTURE_REGION) {
    const sent = await stsFixtureSigned(audience, region);
    return {
      audience: sent[StsCallerHeader.Audience],
      stsUrl: sent[StsCallerHeader.StsUrl] ?? "",
    };
  }

  it("admits a presign for its audience from an allowed role", async () => {
    const sts = fakeSts();
    const verify = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: sts,
      replayCache: rememberingStsReplayCache(),
    });

    expect(await verify(await presign(AUDIENCE))).toEqual({ ok: true });
    expect(sts).toHaveBeenCalledOnce();
  });

  it("refuses another audience without asking STS", async () => {
    const sts = fakeSts();
    const verify = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: sts,
      replayCache: rememberingStsReplayCache(),
    });

    expect(await verify(await presign(DOC_SYNC_INTERNAL_STS_AUDIENCE))).toEqual(
      {
        ok: false,
        reason: StsCallerRefusal.WrongAudience,
      }
    );
    expect(sts).not.toHaveBeenCalled();
  });

  it("refuses a presign presented with no audience without asking STS", async () => {
    const sts = fakeSts();
    const verify = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: sts,
      replayCache: rememberingStsReplayCache(),
    });
    const { stsUrl } = await presign(AUDIENCE);

    expect(await verify({ audience: undefined, stsUrl })).toEqual({
      ok: false,
      reason: StsCallerRefusal.WrongAudience,
    });
    expect(sts).not.toHaveBeenCalled();
  });

  it("refuses a presign that does not sign the audience, before asking STS", async () => {
    const sts = fakeSts();
    const verify = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: sts,
      replayCache: rememberingStsReplayCache(),
    });
    const url = new URL((await presign(AUDIENCE)).stsUrl);
    url.searchParams.set("X-Amz-SignedHeaders", "host");

    expect(
      await verify({ audience: AUDIENCE, stsUrl: url.toString() })
    ).toEqual({ ok: false, reason: StsCallerRefusal.InvalidStsRequest });
    expect(sts).not.toHaveBeenCalled();
  });

  it("refuses a presign made for another service but presented as this one's: STS judges the replay", async () => {
    const forOther = await presign(DOC_SYNC_INTERNAL_STS_AUDIENCE);
    const verify = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: fakeSts(),
      replayCache: rememberingStsReplayCache(),
    });

    expect(
      await verify({ audience: AUDIENCE, stsUrl: forOther.stsUrl })
    ).toEqual({
      ok: false,
      reason: StsCallerRefusal.StsRefused,
    });
  });

  it("refuses a presign for another region's STS without asking it", async () => {
    const sts = fakeSts();
    const verify = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: sts,
      replayCache: rememberingStsReplayCache(),
    });

    expect(await verify(await presign(AUDIENCE, "us-west-2"))).toEqual({
      ok: false,
      reason: StsCallerRefusal.InvalidStsRequest,
    });
    expect(sts).not.toHaveBeenCalled();
  });

  it("refuses a session of a role outside the allow-list", async () => {
    const verify = createInternalStsVerifier(
      { ...config, allowedRoleArns: [OTHER_ROLE_ARN] },
      {
        audience: AUDIENCE,
        fetch: fakeSts(),
        replayCache: rememberingStsReplayCache(),
      }
    );

    expect(await verify(await presign(AUDIENCE))).toEqual({
      ok: false,
      reason: StsCallerRefusal.WrongRole,
    });
  });
});

describe("createInternalStsVerifier's replay cache (ISS-13122)", () => {
  const config = {
    allowedRoleArns: [STS_FIXTURE_ROLE_ARN],
    region: STS_FIXTURE_REGION,
  };

  async function presign() {
    const sent = await stsFixtureSigned(AUDIENCE);
    return { audience: AUDIENCE, stsUrl: sent[StsCallerHeader.StsUrl] ?? "" };
  }

  function query(stsUrl: string, name: string): string {
    return new URL(stsUrl).searchParams.get(name) ?? "";
  }

  function signedAtMs(stsUrl: string): number {
    return amzDateMs(query(stsUrl, "X-Amz-Date")) ?? Number.NaN;
  }

  it("refuses a second use of an accepted presign as replayed, and admits another presign", async () => {
    const sts = fakeSts();
    const verify = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: sts,
      replayCache: rememberingStsReplayCache(),
    });
    const presented = await presign();

    const first = await verify(presented);
    const second = await verify(presented);
    const another = await verify(await presign());

    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: false, reason: InternalStsRefusal.Replayed });
    expect(another).toEqual({ ok: true });
    expect(sts).toHaveBeenCalledTimes(3);
  });

  it("claims the signature for the rest of the presign's life and the clock-skew allowance", async () => {
    const claim = vi.fn<StsReplayCache["claim"]>(() => Promise.resolve(true));
    const presented = await presign();
    const elapsedMs = 12_345;
    const verify = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: fakeSts(),
      replayCache: { claim },
      now: () => signedAtMs(presented.stsUrl) + elapsedMs,
    });

    expect(await verify(presented)).toEqual({ ok: true });
    expect(claim).toHaveBeenCalledExactlyOnceWith(
      query(presented.stsUrl, "X-Amz-Signature"),
      Number(query(presented.stsUrl, "X-Amz-Expires")) * 1000 -
        elapsedMs +
        STS_CLOCK_SKEW_MS
    );
  });

  it("refuses as replayed on an instance whose clock is right a presign an instance running the allowance ahead admitted, until it expires (PR #9296 review)", async () => {
    const presented = await presign();
    const expiresAtMs =
      signedAtMs(presented.stsUrl) +
      Number(query(presented.stsUrl, "X-Amz-Expires")) * 1000;
    let trueMs = signedAtMs(presented.stsUrl);
    const shared = expiringStsReplayCache(() => trueMs);
    const ahead = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: fakeSts(),
      replayCache: shared,
      now: () => trueMs + STS_CLOCK_SKEW_MS,
    });
    const onTime = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: fakeSts(),
      replayCache: shared,
      now: () => trueMs,
    });

    const admitted = await ahead(presented);
    trueMs = expiresAtMs - 1;
    const replayed = await onTime(presented);

    expect(admitted).toEqual({ ok: true });
    expect(replayed).toEqual({
      ok: false,
      reason: InternalStsRefusal.Replayed,
    });
  });

  it("records nothing for a presign STS refused", async () => {
    const claim = vi.fn<StsReplayCache["claim"]>(() => Promise.resolve(true));
    const verify = createInternalStsVerifier(
      { ...config, allowedRoleArns: [OTHER_ROLE_ARN] },
      { audience: AUDIENCE, fetch: fakeSts(), replayCache: { claim } }
    );

    expect(await verify(await presign())).toEqual({
      ok: false,
      reason: StsCallerRefusal.WrongRole,
    });
    expect(claim).not.toHaveBeenCalled();
  });

  it("fails closed as replay_cache_unavailable when the cache cannot answer", async () => {
    const verify = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: fakeSts(),
      replayCache: {
        claim: () => Promise.reject(new Error("connection is closed")),
      },
    });

    expect(await verify(await presign())).toEqual({
      ok: false,
      reason: InternalStsRefusal.ReplayCacheUnavailable,
    });
  });

  it("refuses a presign carrying a second signature, before asking STS", async () => {
    const sts = fakeSts();
    const verify = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: sts,
      replayCache: rememberingStsReplayCache(),
    });
    const presented = await presign();
    const url = new URL(presented.stsUrl);
    url.searchParams.append("X-Amz-Signature", "0".repeat(64));

    expect(
      await verify({ audience: AUDIENCE, stsUrl: url.toString() })
    ).toEqual({ ok: false, reason: StsCallerRefusal.InvalidStsRequest });
    expect(sts).not.toHaveBeenCalled();
  });

  it("refuses as replayed the same presign with its signature percent-encoded, which STS accepts", async () => {
    const sts = fakeSts();
    const verify = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: sts,
      replayCache: rememberingStsReplayCache(),
    });
    const presented = await presign();
    const signature = query(presented.stsUrl, "X-Amz-Signature");
    const encoded = `%${signature.charCodeAt(0).toString(16)}${signature.slice(1)}`;
    const reEncoded = presented.stsUrl.replace(
      `X-Amz-Signature=${signature}`,
      `X-Amz-Signature=${encoded}`
    );

    expect(reEncoded).not.toBe(presented.stsUrl);
    expect(await verify(presented)).toEqual({ ok: true });
    expect(await verify({ audience: AUDIENCE, stsUrl: reEncoded })).toEqual({
      ok: false,
      reason: InternalStsRefusal.Replayed,
    });
    expect(sts).toHaveBeenCalledTimes(2);
  });

  it("refuses a signature in uppercase hex as invalid_sts_request, before asking STS", async () => {
    const sts = fakeSts();
    const verify = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: sts,
      replayCache: rememberingStsReplayCache(),
    });
    const presented = await presign();
    const signature = query(presented.stsUrl, "X-Amz-Signature");
    const upper = presented.stsUrl.replace(signature, signature.toUpperCase());

    expect(upper).not.toBe(presented.stsUrl);
    expect(await verify({ audience: AUDIENCE, stsUrl: upper })).toEqual({
      ok: false,
      reason: StsCallerRefusal.InvalidStsRequest,
    });
    expect(sts).not.toHaveBeenCalled();
  });

  it("refuses a presign that expired while STS answered, recording nothing", async () => {
    const claim = vi.fn<StsReplayCache["claim"]>(() => Promise.resolve(true));
    const presented = await presign();
    const expiresAtMs =
      signedAtMs(presented.stsUrl) +
      Number(query(presented.stsUrl, "X-Amz-Expires")) * 1000;
    const clock = [expiresAtMs - 1, expiresAtMs];
    const verify = createInternalStsVerifier(config, {
      audience: AUDIENCE,
      fetch: fakeSts(),
      replayCache: { claim },
      now: () => clock.shift() ?? expiresAtMs,
    });

    expect(await verify(presented)).toEqual({
      ok: false,
      reason: StsCallerRefusal.InvalidStsRequest,
    });
    expect(claim).not.toHaveBeenCalled();
  });
});

function expiringStsReplayCache(clock: () => number): StsReplayCache {
  const expiresAt = new Map<string, number>();
  return {
    claim(signature, ttlMs) {
      if ((expiresAt.get(signature) ?? Number.NEGATIVE_INFINITY) > clock()) {
        return Promise.resolve(false);
      }
      expiresAt.set(signature, clock() + ttlMs);
      return Promise.resolve(true);
    },
  };
}
