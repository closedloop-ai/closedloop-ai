import { describe, expect, it } from "vitest";
import {
  CLERK_SESSION_TASK_CHOOSE_ORGANIZATION,
  DesktopBootstrapErrorCode,
  desktopBootstrapMintResultSchema,
  desktopBootstrapRedeemResultSchema,
} from "./desktop-bootstrap";

const VALID = {
  code: "bootstrap-code-1",
  expiresAt: "2026-09-24T21:32:52.000Z",
};

describe("desktopBootstrapMintResultSchema", () => {
  it("parses a well-formed mint result", () => {
    expect(desktopBootstrapMintResultSchema.parse(VALID)).toEqual(VALID);
  });

  it("rejects a missing code, rather than yielding undefined", () => {
    const result = desktopBootstrapMintResultSchema.safeParse({
      expiresAt: VALID.expiresAt,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["code"]]);
  });

  it("rejects an EMPTY code, which is the shape a broken mint actually emits", () => {
    const result = desktopBootstrapMintResultSchema.safeParse({
      ...VALID,
      code: "",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["code"]]);
  });

  it("rejects an empty expiresAt", () => {
    const result = desktopBootstrapMintResultSchema.safeParse({
      ...VALID,
      expiresAt: "",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([
      ["expiresAt"],
    ]);
  });

  it("rejects a non-string code rather than coercing it", () => {
    const result = desktopBootstrapMintResultSchema.safeParse({
      ...VALID,
      code: 12_345,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["code"]]);
  });

  it("IGNORES an unknown key, so a newer API cannot strand an older browser", () => {
    const parsed = desktopBootstrapMintResultSchema.parse({
      ...VALID,
      fieldFromANewerApi: "ignored",
    });
    expect(parsed).toEqual(VALID);
    expect(parsed).not.toHaveProperty("fieldFromANewerApi");
  });
});

describe("desktopBootstrapRedeemResultSchema", () => {
  const redeemResult = {
    bootstrapToken: "bootstrap-token",
    expiresAt: VALID.expiresAt,
    pendingUserId: "user_123",
  };

  it("publishes the pending Clerk user separately from an internal identity", () => {
    expect(desktopBootstrapRedeemResultSchema.parse(redeemResult)).toEqual(
      redeemResult
    );
  });

  it("rejects a response that omits the pending user", () => {
    const { pendingUserId: _, ...missingPendingUser } = redeemResult;
    expect(
      desktopBootstrapRedeemResultSchema.safeParse(missingPendingUser).success
    ).toBe(false);
  });
});

describe("DesktopBootstrapErrorCode", () => {
  it("pins the mint, token and organization refusal literals on the wire", () => {
    expect({ ...DesktopBootstrapErrorCode }).toEqual({
      PendingSessionRequired: "PENDING_SESSION_REQUIRED",
      InvalidBody: "INVALID_DESKTOP_BOOTSTRAP",
      Forbidden: "DESKTOP_BOOTSTRAP_FORBIDDEN",
      ServiceRejected: "DESKTOP_BOOTSTRAP_INVALID_REQUEST",
      Failed: "DESKTOP_BOOTSTRAP_FAILED",
      TokenInvalidBody: "INVALID_DESKTOP_BOOTSTRAP_TOKEN",
      TokenFailed: "DESKTOP_BOOTSTRAP_TOKEN_FAILED",
      ProofOfPossessionRequired: "DESKTOP_SESSION_POP_REQUIRED",
      TokenInvalid: "DESKTOP_BOOTSTRAP_TOKEN_INVALID",
      BootstrapRequired: "DESKTOP_BOOTSTRAP_REQUIRED",
      OrganizationInvalidBody: "INVALID_DESKTOP_ORGANIZATION",
      OrganizationFailed: "DESKTOP_ORGANIZATION_FAILED",
      OrganizationAlreadyExists: "DESKTOP_ORGANIZATION_ALREADY_EXISTS",
      BootstrapInvalid: "DESKTOP_BOOTSTRAP_INVALID",
    });
  });

  it("keeps every refusal distinguishable on the wire", () => {
    const codes = Object.values(DesktopBootstrapErrorCode);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("does not reuse the sibling mint's SESSION_REQUIRED spelling", () => {
    expect(Object.values(DesktopBootstrapErrorCode)).not.toContain(
      "SESSION_REQUIRED"
    );
    expect(DesktopBootstrapErrorCode.PendingSessionRequired).toBe(
      "PENDING_SESSION_REQUIRED"
    );
  });
});

describe("CLERK_SESSION_TASK_CHOOSE_ORGANIZATION", () => {
  it("is Clerk's own task key, spelled exactly", () => {
    expect(CLERK_SESSION_TASK_CHOOSE_ORGANIZATION).toBe("choose-organization");
  });
});
