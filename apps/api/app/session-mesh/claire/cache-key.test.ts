import {
  ClaireAccessScope,
  claireLookupValidator,
} from "@repo/api/src/types/claire";
import { describe, expect, it } from "vitest";
import {
  type ClaireKeyInput,
  deriveClaireCacheKey,
  isClaireWorkspaceVerifiable,
} from "./cache-key";

const BASE: ClaireKeyInput = {
  organizationId: "0199a1b2-0000-7000-8000-0000000000a1",
  accessScope: ClaireAccessScope.Organization,
  userId: "0199a1b2-0000-7000-8000-0000000000b1",
  analysis: { type: "caller_map", version: 1 },
  workspace: {
    repository: "github.com/acme/app",
    revision: "abc123",
    dirty: false,
    configurationHash: "cfg-1",
    directories: ["src/a", "src/b"],
  },
  sources: [
    { path: "src/a/x.ts", contentHash: "h-x" },
    { path: "src/b/y.ts", contentHash: "h-y" },
  ],
  dependencies: [
    { name: "react", version: "19.0.0" },
    { name: "zod", version: "4.6.7" },
  ],
};

const VARIANTS: [string, ClaireKeyInput][] = [
  [
    "tenant",
    { ...BASE, organizationId: "0199a1b2-0000-7000-8000-0000000000a2" },
  ],
  ["access scope", { ...BASE, accessScope: ClaireAccessScope.Author }],
  ["analysis type", { ...BASE, analysis: { type: "test_map", version: 1 } }],
  [
    "analysis version",
    { ...BASE, analysis: { type: "caller_map", version: 2 } },
  ],
  [
    "revision",
    { ...BASE, workspace: { ...BASE.workspace, revision: "def456" } },
  ],
  [
    "dirty state",
    {
      ...BASE,
      workspace: { ...BASE.workspace, dirty: true, dirtyStateHash: "d-1" },
    },
  ],
  [
    "configuration",
    { ...BASE, workspace: { ...BASE.workspace, configurationHash: "cfg-2" } },
  ],
  [
    "directory assumptions",
    { ...BASE, workspace: { ...BASE.workspace, directories: ["src/a"] } },
  ],
  [
    "dependency manifest",
    { ...BASE, dependencies: [{ name: "react", version: "19.1.0" }] },
  ],
  [
    "source identity",
    {
      ...BASE,
      sources: [
        { path: "src/a/x.ts", contentHash: "h-x2" },
        { path: "src/b/y.ts", contentHash: "h-y" },
      ],
    },
  ],
];

describe("deriveClaireCacheKey", () => {
  it("ignores the order in which identity lists arrive", () => {
    const reordered: ClaireKeyInput = {
      ...BASE,
      workspace: { ...BASE.workspace, directories: ["src/b", "src/a"] },
      sources: [...BASE.sources].reverse(),
      dependencies: [...BASE.dependencies].reverse(),
    };

    expect(deriveClaireCacheKey(reordered)).toBe(deriveClaireCacheKey(BASE));
  });

  it.each(VARIANTS)("changes when the %s changes", (_name, variant) => {
    expect(deriveClaireCacheKey(variant)).not.toBe(deriveClaireCacheKey(BASE));
  });

  it("keys an author-scoped artifact to its author and an organization one to nobody", () => {
    const author = { ...BASE, accessScope: ClaireAccessScope.Author };
    const otherUser = "0199a1b2-0000-7000-8000-0000000000b2";

    expect(deriveClaireCacheKey({ ...author, userId: otherUser })).not.toBe(
      deriveClaireCacheKey(author)
    );
    expect(deriveClaireCacheKey({ ...BASE, userId: otherUser })).toBe(
      deriveClaireCacheKey(BASE)
    );
  });
});

describe("isClaireWorkspaceVerifiable", () => {
  it("refuses a dirty tree without a fingerprint of its changes", () => {
    const parsed = claireLookupValidator.parse({
      schemaVersion: 1,
      agentId: "claude:a",
      analysis: BASE.analysis,
      workspace: { ...BASE.workspace, dirty: true },
      sources: BASE.sources,
    });

    expect(isClaireWorkspaceVerifiable(parsed.workspace)).toBe(false);
    expect(
      isClaireWorkspaceVerifiable({ ...parsed.workspace, dirtyStateHash: "d" })
    ).toBe(true);
    expect(isClaireWorkspaceVerifiable(BASE.workspace)).toBe(true);
  });
});
