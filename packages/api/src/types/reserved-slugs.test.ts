import { describe, expect, it } from "vitest";
import {
  isPathSafeSlug,
  isReservedOrgSlug,
  orgSlugSchema,
  RESERVED_ORG_SLUGS,
} from "./reserved-slugs";
import { findIssue } from "./zod-issue.test-helpers";

describe("RESERVED_ORG_SLUGS", () => {
  it("contains all non-org-scoped top-level routes", () => {
    const required = [
      "sign-in",
      "sign-up",
      "onboarding",
      "api",
      "d",
      "rum-validation",
      "health",
      "auth",
      "sso",
      "oauth",
      "callback",
      "connect",
      "sso-callback",
      "accept-invitation",
      "_next",
    ];
    for (const slug of required) {
      expect(RESERVED_ORG_SLUGS).toContain(slug);
    }
  });

  it("does not contain org-scoped routes", () => {
    const orgScoped = [
      "prds",
      "features",
      "settings",
      "agents",
      "loops",
      "teams",
    ];
    for (const slug of orgScoped) {
      expect(RESERVED_ORG_SLUGS).not.toContain(slug);
    }
  });
});

describe("isReservedOrgSlug", () => {
  it("returns true for reserved slugs", () => {
    expect(isReservedOrgSlug("api")).toBe(true);
    expect(isReservedOrgSlug("sign-in")).toBe(true);
    expect(isReservedOrgSlug("rum-validation")).toBe(true);
    expect(isReservedOrgSlug("_next")).toBe(true);
    expect(isReservedOrgSlug("auth")).toBe(true);
  });

  it("returns false for non-reserved slugs", () => {
    expect(isReservedOrgSlug("closedloop")).toBe(false);
    expect(isReservedOrgSlug("acme-corp")).toBe(false);
    expect(isReservedOrgSlug("my-org")).toBe(false);
    expect(isReservedOrgSlug("settings")).toBe(false);
  });

  it("is case-insensitive", () => {
    expect(isReservedOrgSlug("API")).toBe(true);
    expect(isReservedOrgSlug("SIGN-IN")).toBe(true);
    expect(isReservedOrgSlug("Auth")).toBe(true);
  });
});

describe("orgSlugSchema", () => {
  it("accepts valid slugs", () => {
    expect(orgSlugSchema.safeParse("closedloop").success).toBe(true);
    expect(orgSlugSchema.safeParse("acme-corp").success).toBe(true);
    expect(orgSlugSchema.safeParse("my-org-123").success).toBe(true);
    expect(orgSlugSchema.safeParse("a1").success).toBe(true);
  });

  it("rejects a reserved slug for the reserved-list reason alone", () => {
    const result = orgSlugSchema.safeParse("api");
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toHaveLength(1);
      const issue = findIssue(result.error.issues, []);
      expect(issue?.code).toBe(RESERVED_REASON_CODE);
      expect(issue?.message).toBe(RESERVED_REASON_MESSAGE);
    }
  });

  it("rejects every reserved slug for the reserved-list reason, including the two that also break the slug shape", () => {
    for (const slug of RESERVED_ORG_SLUGS) {
      const result = orgSlugSchema.safeParse(slug);
      expect(result.success).toBe(false);
      if (!result.success) {
        const reservedIssues = result.error.issues.filter(
          (issue) => issue.code === RESERVED_REASON_CODE
        );
        expect(reservedIssues).toHaveLength(1);
        expect(reservedIssues[0]?.message).toBe(RESERVED_REASON_MESSAGE);
        expect(reservedIssues[0]?.path).toEqual([]);
      }
    }
  });

  it("rejects slugs that are too short for the length reason", () => {
    const result = orgSlugSchema.safeParse("a");
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toHaveLength(1);
      expect(findIssue(result.error.issues, [])?.code).toBe("too_small");
    }
  });

  it("rejects slugs that are too long for the length reason", () => {
    const result = orgSlugSchema.safeParse("a".repeat(65));
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toHaveLength(1);
      expect(findIssue(result.error.issues, [])?.code).toBe("too_big");
    }
  });

  it("accepts slugs at boundary lengths", () => {
    expect(orgSlugSchema.safeParse("ab").success).toBe(true);
    expect(orgSlugSchema.safeParse("a".repeat(64)).success).toBe(true);
  });

  it.each([
    ["uppercase letters", "MyOrg"],
    ["a space", "my org"],
    ["an underscore", "my_org"],
    ["a dot", "my.org"],
    ["an at sign", "my@org"],
    ["a leading hyphen", "-myorg"],
    ["a trailing hyphen", "myorg-"],
    ["both a leading and a trailing hyphen", "-myorg-"],
  ])("rejects a slug with %s for the charset reason", (_label, slug) => {
    const result = orgSlugSchema.safeParse(slug);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toHaveLength(1);
      expect(findIssue(result.error.issues, [])?.code).toBe(
        CHARSET_REASON_CODE
      );
    }
  });

  it("rejects an empty string for both the length and the charset reason", () => {
    const result = orgSlugSchema.safeParse("");
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.code)).toEqual([
        "too_small",
        CHARSET_REASON_CODE,
      ]);
    }
  });
});

describe("isPathSafeSlug", () => {
  it("accepts normal kebab-case org slugs", () => {
    expect(isPathSafeSlug("closedloop")).toBe(true);
    expect(isPathSafeSlug("acme-corp")).toBe(true);
    expect(isPathSafeSlug("my-org-123")).toBe(true);
  });

  it("accepts legacy Clerk-id-fallback slugs that orgSlugSchema rejects", () => {
    const legacyClerkSlug = "org_2abcDEF0123456789";
    const orgSlugResult = orgSlugSchema.safeParse(legacyClerkSlug);
    expect(orgSlugResult.success).toBe(false);
    if (!orgSlugResult.success) {
      expect(findIssue(orgSlugResult.error.issues, [])?.code).toBe(
        CHARSET_REASON_CODE
      );
    }
    expect(isPathSafeSlug(legacyClerkSlug)).toBe(true);
    expect(isPathSafeSlug("org_legacy_clerk_id")).toBe(true);
  });

  it("rejects empty strings", () => {
    expect(isPathSafeSlug("")).toBe(false);
  });

  it("rejects forward slashes so a segment cannot reshape the path", () => {
    expect(isPathSafeSlug("evil/../other")).toBe(false);
    expect(isPathSafeSlug("a/b")).toBe(false);
  });

  it("rejects a decoded encoded-slash open-redirect payload", () => {
    expect(isPathSafeSlug("/evil.example")).toBe(false);
    expect(isPathSafeSlug("//evil.example")).toBe(false);
  });

  it("rejects query/fragment separators that would reshape the redirect target", () => {
    expect(isPathSafeSlug("foo?next=evil")).toBe(false);
    expect(isPathSafeSlug("foo#evil")).toBe(false);
  });

  it("rejects '%' so a double-encoded delimiter cannot survive still-encoded", () => {
    expect(isPathSafeSlug("%2Fevil.example")).toBe(false);
    expect(isPathSafeSlug("foo%3Fnext")).toBe(false);
    expect(isPathSafeSlug("foo%25")).toBe(false);
  });

  it("rejects backslashes", () => {
    expect(isPathSafeSlug("a\\b")).toBe(false);
  });

  it("rejects leading dots so a slug cannot climb the path", () => {
    expect(isPathSafeSlug("..")).toBe(false);
    expect(isPathSafeSlug(".hidden")).toBe(false);
  });

  it("rejects control characters (incl. NUL, newline, tab, and DEL)", () => {
    expect(isPathSafeSlug(`a${String.fromCharCode(0)}b`)).toBe(false);
    expect(isPathSafeSlug(`a${String.fromCharCode(10)}b`)).toBe(false);
    expect(isPathSafeSlug(`a${String.fromCharCode(9)}b`)).toBe(false);
    expect(isPathSafeSlug(`a${String.fromCharCode(127)}b`)).toBe(false);
  });

  it("does not reject a plain space (0x20 is above the control range)", () => {
    expect(isPathSafeSlug("a b")).toBe(true);
  });
});

const RESERVED_REASON_CODE = "custom";
const RESERVED_REASON_MESSAGE = "This slug is reserved and cannot be used";
const CHARSET_REASON_CODE = "invalid_format";
