import { describe, expect, it } from "vitest";
import {
  addSchemaToUrl,
  formatSearchPath,
  normalizeExplicitSchemaName,
  normalizePreviewSchemaName,
  resolveSchemaName,
} from "./schema-utils";

const PG_IDENT_MAX = 63;
const PREVIEW_PREFIX = /^preview_/;
const PREVIEW_FEAT_BRANCH = /^preview_feat_my_branch_[0-9a-f]{8}$/;

describe("resolveSchemaName", () => {
  it("prefers an explicit PGSCHEMA over anything else", () => {
    expect(
      resolveSchemaName({
        pgSchema: "My-Schema",
        vercelEnv: "preview",
        vercelGitCommitRef: "feat/x",
      })
    ).toBe("my_schema");
  });

  it("falls through to null when an explicit schema normalizes to nothing", () => {
    expect(resolveSchemaName({ pgSchema: "---" })).toBeNull();
  });

  it("derives a preview schema from the branch ref", () => {
    const name = resolveSchemaName({
      vercelEnv: "preview",
      vercelGitCommitRef: "feat/my-branch",
    });

    expect(name).toMatch(PREVIEW_PREFIX);
    expect(name).toContain("feat_my_branch");
  });

  it("returns null outside preview, even with a branch ref", () => {
    expect(
      resolveSchemaName({
        vercelEnv: "production",
        vercelGitCommitRef: "main",
      })
    ).toBeNull();
  });

  it("returns null in preview with no branch ref", () => {
    expect(resolveSchemaName({ vercelEnv: "preview" })).toBeNull();
  });

  it("returns null for an empty environment", () => {
    expect(resolveSchemaName({})).toBeNull();
    expect(resolveSchemaName({ pgSchema: null, vercelEnv: null })).toBeNull();
  });
});

describe("addSchemaToUrl", () => {
  const url = "postgresql://user:pass@host:5432/db";

  it("returns the url untouched when there is no schema", () => {
    expect(addSchemaToUrl(url, null)).toBe(url);
  });

  it("appends the schema as a query parameter", () => {
    expect(addSchemaToUrl(url, "preview_x")).toContain("schema=preview_x");
  });

  it("does NOT overwrite a schema the url already carries", () => {
    const withSchema = `${url}?schema=explicit`;

    expect(addSchemaToUrl(withSchema, "derived")).toContain("schema=explicit");
    expect(addSchemaToUrl(withSchema, "derived")).not.toContain("derived");
  });

  it("preserves other query parameters", () => {
    const result = addSchemaToUrl(`${url}?sslmode=require`, "preview_x");

    expect(result).toContain("sslmode=require");
    expect(result).toContain("schema=preview_x");
  });
});

describe("normalizeExplicitSchemaName", () => {
  it("lowercases and collapses runs of separators to one underscore", () => {
    expect(normalizeExplicitSchemaName("My--Weird..Name")).toBe(
      "my_weird_name"
    );
  });

  it("strips leading and trailing underscores", () => {
    expect(normalizeExplicitSchemaName("__edge__")).toBe("edge");
  });

  it("caps at the Postgres identifier limit", () => {
    expect(normalizeExplicitSchemaName("a".repeat(200))).toHaveLength(
      PG_IDENT_MAX
    );
  });

  it("returns an empty string when nothing survives normalization", () => {
    expect(normalizeExplicitSchemaName("///")).toBe("");
  });
});

describe("normalizePreviewSchemaName", () => {
  it("prefixes, slugifies, and appends a stable hash", () => {
    const name = normalizePreviewSchemaName("feat/My-Branch");

    expect(name).toMatch(PREVIEW_FEAT_BRANCH);
  });

  it("is deterministic for the same ref", () => {
    expect(normalizePreviewSchemaName("feat/x")).toBe(
      normalizePreviewSchemaName("feat/x")
    );
  });

  it("distinguishes refs that slugify identically", () => {
    expect(normalizePreviewSchemaName("feat/x")).not.toBe(
      normalizePreviewSchemaName("feat-x")
    );
  });

  it("stays within the Postgres identifier limit for a very long ref", () => {
    const name = normalizePreviewSchemaName(`feat/${"a".repeat(300)}`);

    expect(name.length).toBeLessThanOrEqual(PG_IDENT_MAX);
    expect(name).toMatch(PREVIEW_PREFIX);
  });

  it("still produces a usable name when the slug would be empty", () => {
    const name = normalizePreviewSchemaName("///");

    expect(name).toMatch(PREVIEW_PREFIX);
    expect(name.length).toBeGreaterThan("preview_".length);
  });
});

describe("formatSearchPath", () => {
  it("leaves a plain identifier unquoted", () => {
    expect(formatSearchPath("public")).toBe("public");
    expect(formatSearchPath("preview_feat_x_1a2b3c4d")).toBe(
      "preview_feat_x_1a2b3c4d"
    );
  });

  it("quotes a name with non-identifier characters", () => {
    expect(formatSearchPath("has-dash")).toBe('"has-dash"');
    expect(formatSearchPath("has space")).toBe('"has space"');
  });

  it("quotes a name starting with a digit", () => {
    expect(formatSearchPath("1schema")).toBe('"1schema"');
  });

  it("escapes embedded double quotes by doubling them", () => {
    expect(formatSearchPath('we"ird')).toBe('"we""ird"');
  });

  it("quotes and escapes a name that is only quotes", () => {
    expect(formatSearchPath('"')).toBe('""""');
  });
});
