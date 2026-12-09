import { log } from "@repo/observability/log";
import { StsCallerHeader } from "@repo/realtime-contract/sts-caller";
import { Hono } from "hono";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";
import { HttpServiceErrorCode, serviceErrorHandler } from "../errors";
import {
  InternalAuthKind,
  type InternalAuthVariables,
  requireInternalAuth,
} from "../internal-auth";
import {
  InternalOidcVerdict,
  type InternalOidcVerification,
  type InternalOidcVerifier,
} from "../internal-oidc";
import {
  InternalStsRefusal,
  type InternalStsVerdict,
  type InternalStsVerifier,
} from "../internal-sts";

const TOKEN = "header.payload.signature";
const FAULT_EVENT = "test.fault";

const STS_URL = "https://sts.us-east-1.amazonaws.com/?Action=GetCallerIdentity";
const AUDIENCE = "service-internal";

let downstream: Mock<() => void>;
let rejection: string | undefined;
let stsRejection: string | undefined;
let admittedBy: InternalAuthKind | undefined;

function appWith(
  verify: InternalOidcVerifier,
  verifySts?: InternalStsVerifier
) {
  const app = new Hono<{ Variables: InternalAuthVariables }>();
  app.onError(serviceErrorHandler(FAULT_EVENT));
  app.use("*", async (c, next) => {
    await next();
    rejection = c.get("internalOidcRejection");
    stsRejection = c.get("internalStsRejection");
    admittedBy = c.get("internalAuth");
  });
  app.use("*", requireInternalAuth({ verifyOidc: verify, verifySts }));
  app.get("/internal/x", (c) => {
    downstream();
    return c.json({ ok: true });
  });
  return app;
}

const verifying = (verification: InternalOidcVerification) =>
  vi.fn<InternalOidcVerifier>(() => Promise.resolve(verification));

const stsVerifying = (verdict: InternalStsVerdict) =>
  vi.fn<InternalStsVerifier>(() => Promise.resolve(verdict));

const get = (
  app: Hono<{ Variables: InternalAuthVariables }>,
  auth?: string,
  extra: Record<string, string> = {}
) =>
  app.request("/internal/x", {
    headers: {
      ...(auth === undefined ? {} : { authorization: auth }),
      ...extra,
    },
  });

const STS_HEADERS = {
  [StsCallerHeader.Audience]: AUDIENCE,
  [StsCallerHeader.StsUrl]: STS_URL,
};

beforeEach(() => {
  downstream = vi.fn<() => void>();
  rejection = undefined;
  stsRejection = undefined;
  admittedBy = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("requireInternalAuth", () => {
  it("hands a verified bearer to the next handler", async () => {
    const verify = verifying({ verdict: InternalOidcVerdict.Verified });

    const response = await get(appWith(verify), `Bearer ${TOKEN}`);

    expect(response.status).toBe(200);
    expect(verify).toHaveBeenCalledExactlyOnceWith(TOKEN);
    expect(downstream).toHaveBeenCalledOnce();
    expect(admittedBy).toBe(InternalAuthKind.Oidc);
  });

  it("answers a rejected bearer 401 unauthorized and records the reason", async () => {
    const verify = verifying({
      verdict: InternalOidcVerdict.Rejected,
      reason: "aud",
    });

    const response = await get(appWith(verify), `Bearer ${TOKEN}`);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      code: HttpServiceErrorCode.Unauthorized,
    });
    expect(rejection).toBe("aud");
    expect(downstream).not.toHaveBeenCalled();
  });

  it("fails closed with an empty 503 when the JWKS is unavailable", async () => {
    const verify = verifying({ verdict: InternalOidcVerdict.Unavailable });

    const response = await get(appWith(verify), `Bearer ${TOKEN}`);

    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
    expect(downstream).not.toHaveBeenCalled();
  });

  it.each([
    ["no Authorization header", undefined],
    ["a non-bearer scheme", `Basic ${TOKEN}`],
    ["a bearer with no token", "Bearer "],
    ["a token with a space in it", `Bearer ${TOKEN} extra`],
  ])("answers %s 401 without verifying", async (_label, auth) => {
    const verify = verifying({ verdict: InternalOidcVerdict.Verified });

    const response = await get(appWith(verify), auth);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      code: HttpServiceErrorCode.Unauthorized,
    });
    expect(verify).not.toHaveBeenCalled();
    expect(downstream).not.toHaveBeenCalled();
  });

  it("lets a throwing verifier reach onError, which answers 500", async () => {
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const verify = vi.fn<InternalOidcVerifier>(() =>
      Promise.reject(new Error("boom"))
    );

    const response = await get(appWith(verify), `Bearer ${TOKEN}`);

    expect(response.status).toBe(500);
    expect(error).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      expect.objectContaining({ event: FAULT_EVENT })
    );
    expect(downstream).not.toHaveBeenCalled();
  });

  describe("with an STS verifier (ISS-13108)", () => {
    it("admits a request with no Authorization header on a verified presign", async () => {
      const verify = verifying({ verdict: InternalOidcVerdict.Verified });
      const verifySts = stsVerifying({ ok: true });

      const response = await get(
        appWith(verify, verifySts),
        undefined,
        STS_HEADERS
      );

      expect(response.status).toBe(200);
      expect(verifySts).toHaveBeenCalledExactlyOnceWith({
        audience: AUDIENCE,
        stsUrl: STS_URL,
      });
      expect(verify).not.toHaveBeenCalled();
      expect(downstream).toHaveBeenCalledOnce();
      expect(admittedBy).toBe(InternalAuthKind.Sts);
    });

    it.each([
      InternalStsRefusal.WrongAudience,
      InternalStsRefusal.InvalidStsRequest,
      InternalStsRefusal.StsRefused,
      InternalStsRefusal.WrongRole,
      InternalStsRefusal.Replayed,
    ])("answers a %s presign 401 and records the reason", async (reason) => {
      const verifySts = stsVerifying({ ok: false, reason });

      const response = await get(
        appWith(
          verifying({ verdict: InternalOidcVerdict.Verified }),
          verifySts
        ),
        undefined,
        STS_HEADERS
      );

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        code: HttpServiceErrorCode.Unauthorized,
      });
      expect(stsRejection).toBe(reason);
      expect(downstream).not.toHaveBeenCalled();
    });

    it.each([
      ["STS is unreachable", InternalStsRefusal.StsUnavailable],
      [
        "the replay cache cannot answer (ISS-13122)",
        InternalStsRefusal.ReplayCacheUnavailable,
      ],
    ])(
      "fails closed with an empty 503 when %s, and records the reason",
      async (_label, reason) => {
        const verifySts = stsVerifying({ ok: false, reason });

        const response = await get(
          appWith(
            verifying({ verdict: InternalOidcVerdict.Verified }),
            verifySts
          ),
          undefined,
          STS_HEADERS
        );

        expect(response.status).toBe(503);
        expect(await response.text()).toBe("");
        expect(stsRejection).toBe(reason);
        expect(downstream).not.toHaveBeenCalled();
      }
    );

    it("judges a request that sends a bearer by the bearer alone", async () => {
      const verify = verifying({
        verdict: InternalOidcVerdict.Rejected,
        reason: "aud",
      });
      const verifySts = stsVerifying({ ok: true });

      const response = await get(
        appWith(verify, verifySts),
        `Bearer ${TOKEN}`,
        STS_HEADERS
      );

      expect(response.status).toBe(401);
      expect(verifySts).not.toHaveBeenCalled();
      expect(downstream).not.toHaveBeenCalled();
    });

    it("answers a request with neither credential 401 without verifying", async () => {
      const verifySts = stsVerifying({ ok: true });

      const response = await get(
        appWith(
          verifying({ verdict: InternalOidcVerdict.Verified }),
          verifySts
        ),
        undefined,
        { [StsCallerHeader.Audience]: AUDIENCE }
      );

      expect(response.status).toBe(401);
      expect(verifySts).not.toHaveBeenCalled();
    });
  });

  it("answers a presign 401 without judging it while no STS verifier is set", async () => {
    const verify = verifying({ verdict: InternalOidcVerdict.Verified });

    const response = await get(appWith(verify), undefined, STS_HEADERS);

    expect(response.status).toBe(401);
    expect(verify).not.toHaveBeenCalled();
    expect(downstream).not.toHaveBeenCalled();
  });
});
