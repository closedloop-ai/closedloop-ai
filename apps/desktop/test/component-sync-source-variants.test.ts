import assert from "node:assert/strict";
import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import {
  SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES,
  SYNCED_COMPONENT_VARIANTS_MAX,
  SYNCED_COMPONENT_VARIANTS_MAX_SERIALIZED_BYTES,
  SyncedComponentVariantsTruncatedReason,
  serializedJsonUtf8ByteSize,
} from "@repo/api/src/types/synced-component-content";
import {
  SYNTHETIC_GITHUB_TOKEN,
  SYNTHETIC_GOOGLE_TOKEN,
} from "@repo/lib/security/synthetic-secrets.test-helpers";
import { test } from "vitest";
import { loadSyncedComponentRows } from "../src/main/database/component-sync-source.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";

const SELECTS_CONTENT_COLUMN_RE = /SELECT[\s\S]*?\bcontent\b\s*,/;

const RANKS_ELIGIBLE_ROWS_ONLY_RE = /AND content IS NOT NULL/;

type ComponentRow = Record<string, unknown>;
type VersionRow = Record<string, unknown>;

function componentRow(overrides: ComponentRow = {}): ComponentRow {
  return {
    id: "cmp-1",
    component_kind: "agent",
    external_id: "reviewer",
    component_key: "reviewer",
    name: "reviewer",
    version: null,
    harness: "claude",
    description: null,
    source_url: null,
    install_path: "/home/u/.claude/agents/reviewer.md",
    pack_id: null,
    scope: "user",
    project_path: null,
    metadata: null,
    content: "PRIMARY BODY",
    content_hash: "hash-primary",
    resolved_state: "resolved",
    first_seen_at: "2026-01-01T00:00:00.000Z",
    last_seen_at: "2026-01-02T00:00:00.000Z",
    uninstalled_at: null,
    ...overrides,
  };
}

function versionRow(overrides: VersionRow = {}): VersionRow {
  return {
    component_kind: "agent",
    component_key: "reviewer",
    content_hash: "hash-variant",
    content: "VARIANT BODY",
    format: "md",
    first_seen_at: "2026-01-01T00:00:00.000Z",
    last_seen_at: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}

function fakePrisma(
  components: ComponentRow[],
  versions: VersionRow[]
): { prisma: DesktopPrisma; versionQueries: string[] } {
  const versionQueries: string[] = [];
  const reader = {
    $queryRawUnsafe: (sql: string, ..._params: unknown[]) => {
      if (sql.includes("FROM agent_component_versions")) {
        versionQueries.push(sql);
        if (RANKS_ELIGIBLE_ROWS_ONLY_RE.test(sql)) {
          return Promise.resolve(versions.filter(isRankableVersionRow));
        }
        return Promise.resolve(versions);
      }
      return Promise.resolve(components);
    },
  };
  const prisma = {
    read: (fn: (client: unknown) => Promise<unknown>) =>
      Promise.resolve().then(() => fn(reader)),
  } as unknown as DesktopPrisma;
  return { prisma, versionQueries };
}

test("omits `variants` entirely when the component has no retained revisions", async () => {
  const { prisma } = fakePrisma(
    [componentRow()],
    [versionRow({ content_hash: "hash-primary", content: "PRIMARY BODY" })]
  );
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.equal(
    Object.hasOwn(component, "variants"),
    false,
    "variants must be omitted, not an empty array"
  );
});

test("carries a retained variant and never re-sends the primary revision", async () => {
  const { prisma } = fakePrisma(
    [componentRow()],
    [
      versionRow({ content_hash: "hash-primary", content: "PRIMARY BODY" }),
      versionRow({ content_hash: "hash-variant", content: "VARIANT BODY" }),
    ]
  );
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.deepEqual(
    component.variants?.map((variant) => variant.contentHash),
    ["hash-variant"],
    "only the non-primary revision rides along"
  );
  assert.equal(component.variants?.[0].content, "VARIANT BODY");
  assert.equal(component.variants?.[0].format, "md");
  assert.equal(component.contentHash, "hash-primary");
});

test("ISS-4965: redacts secrets in the primary body and every variant body", async () => {
  const primary = `PRIMARY ${SYNTHETIC_GITHUB_TOKEN}`;
  const variant = `VARIANT ${SYNTHETIC_GITHUB_TOKEN}`;
  const { prisma } = fakePrisma(
    [componentRow({ component_kind: "skill", content: primary })],
    [
      versionRow({
        component_kind: "skill",
        content_hash: "hash-variant",
        content: variant,
      }),
    ]
  );
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.equal(component.content, "PRIMARY [REDACTED:ghp]");
  assert.equal(component.variants?.[0].content, "VARIANT [REDACTED:ghp]");
  assert.equal(component.contentHash, "hash-primary");
  assert.equal(component.usageScopeHash, rawUsageDigest(primary));
  assert.equal(component.variants?.[0].usageScopeHash, rawUsageDigest(variant));
});

test("ISS-4965: a clean body sends no usage digest", async () => {
  const { prisma } = fakePrisma(
    [componentRow()],
    [versionRow({ content_hash: "hash-variant", content: "VARIANT BODY" })]
  );
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.equal(Object.hasOwn(component, "usageScopeHash"), false);
  assert.equal(
    Object.hasOwn(component.variants?.[0] ?? {}, "usageScopeHash"),
    false
  );
  assert.equal(component.variants?.[0].content, "VARIANT BODY");
});

test("ISS-4965: clamps the redacted body, so a marker cannot push it past the budget", async () => {
  const tail = ` ${SYNTHETIC_GOOGLE_TOKEN}`;
  const raw = `${"x".repeat(
    SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES - tail.length
  )}${tail}`;
  assert.equal(
    serializedJsonUtf8ByteSize(raw),
    SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES
  );
  const { prisma } = fakePrisma([componentRow({ content: raw })], []);
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.ok(
    serializedJsonUtf8ByteSize(component.content ?? "") <=
      SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES
  );
  assert.ok(!component.content?.includes(SYNTHETIC_GOOGLE_TOKEN));
});

test("stops filling variants at the serialized-byte budget instead of over-filling the component", async () => {
  const big = "x".repeat(
    Math.floor(SYNCED_COMPONENT_VARIANTS_MAX_SERIALIZED_BYTES * 0.9)
  );
  const { prisma } = fakePrisma(
    [componentRow()],
    [
      versionRow({ content_hash: "hash-a", content: big }),
      versionRow({ content_hash: "hash-b", content: big }),
    ]
  );
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.equal(
    component.variants?.length,
    1,
    "the over-budget variant is dropped"
  );
  const spent = (component.variants ?? []).reduce(
    (total, variant) =>
      total +
      serializedJsonUtf8ByteSize(variant.content) +
      serializedJsonUtf8ByteSize(variant.contentHash),
    0
  );
  assert.ok(
    spent <= SYNCED_COMPONENT_VARIANTS_MAX_SERIALIZED_BYTES,
    `variant payload ${spent} must stay within the budget`
  );
});

test("caps the variant count so a pathological identity cannot inflate a batch", async () => {
  const versions = Array.from(
    { length: SYNCED_COMPONENT_VARIANTS_MAX + 5 },
    (_, index) =>
      versionRow({ content_hash: `hash-${index}`, content: `body-${index}` })
  );
  const { prisma } = fakePrisma([componentRow()], versions);
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.equal(component.variants?.length, SYNCED_COMPONENT_VARIANTS_MAX);
});

test("carries an EMPTY retained revision — it is a real hash, not a missing body", async () => {
  const { prisma } = fakePrisma(
    [componentRow()],
    [
      versionRow({ content_hash: "hash-empty", content: "" }),
      versionRow({ content_hash: "hash-real", content: "REAL" }),
    ]
  );
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.deepEqual(
    component.variants?.map((variant) => variant.contentHash),
    ["hash-empty", "hash-real"]
  );
});

test("skips a revision whose body column is NULL rather than shipping a hollow row", async () => {
  const { prisma } = fakePrisma(
    [componentRow()],
    [
      versionRow({ content_hash: "hash-null", content: null }),
      versionRow({ content_hash: "hash-real", content: "REAL" }),
    ]
  );
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.deepEqual(
    component.variants?.map((variant) => variant.contentHash),
    ["hash-real"]
  );
});

test("caps candidates per family IN SQL, before any body column is read", async () => {
  const { prisma, versionQueries } = fakePrisma(
    [componentRow()],
    [versionRow({ content_hash: "hash-variant", content: "VARIANT BODY" })]
  );
  await loadSyncedComponentRows(prisma, ["cmp-1"]);

  const [identityQuery, bodyQuery] = versionQueries;
  assert.ok(identityQuery?.includes("ROW_NUMBER() OVER"));
  assert.ok(
    identityQuery?.includes("PARTITION BY component_kind, component_key")
  );
  assert.ok(identityQuery?.includes("family_rank <="));
  assert.equal(
    SELECTS_CONTENT_COLUMN_RE.test(identityQuery ?? ""),
    false,
    "the ranking pass must not select the body column"
  );
  assert.ok(bodyQuery?.includes("content"));
});

test("stops at the first over-budget revision instead of skipping to an older smaller one", async () => {
  const huge = "x".repeat(SYNCED_COMPONENT_VARIANTS_MAX_SERIALIZED_BYTES);
  const { prisma } = fakePrisma(
    [componentRow()],
    [
      versionRow({ content_hash: "hash-newest", content: "SMALL" }),
      versionRow({ content_hash: "hash-huge", content: huge }),
      versionRow({ content_hash: "hash-older", content: "ALSO SMALL" }),
    ]
  );
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);

  assert.deepEqual(
    component.variants?.map((variant) => variant.contentHash),
    ["hash-newest"]
  );
});

test("forwards the PRIMARY revision's own first-observation date", async () => {
  const { prisma } = fakePrisma(
    [componentRow()],
    [
      versionRow({
        content_hash: "hash-primary",
        content: "PRIMARY BODY",
        first_seen_at: "2026-01-04T00:00:00.000Z",
      }),
      versionRow({ content_hash: "hash-variant", content: "VARIANT BODY" }),
    ]
  );
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);

  assert.equal(component.contentFirstSeenAt, "2026-01-04T00:00:00.000Z");
});

test("omits contentFirstSeenAt when no version row matches the primary hash", async () => {
  const { prisma } = fakePrisma(
    [componentRow()],
    [versionRow({ content_hash: "hash-variant", content: "VARIANT BODY" })]
  );
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.equal(Object.hasOwn(component, "contentFirstSeenAt"), false);
});

test("does not query the versions table when the batch loaded no components", async () => {
  const { prisma, versionQueries } = fakePrisma([], []);
  const components = await loadSyncedComponentRows(prisma, []);
  assert.deepEqual(components, []);
  assert.equal(versionQueries.length, 0);
});

test("matches variants to the component family, not across identities", async () => {
  const { prisma } = fakePrisma(
    [
      componentRow(),
      componentRow({
        id: "cmp-2",
        external_id: "planner",
        component_key: "planner",
        content_hash: "hash-planner",
      }),
    ],
    [versionRow({ content_hash: "hash-variant", component_key: "reviewer" })]
  );
  const components = await loadSyncedComponentRows(prisma, ["cmp-1", "cmp-2"]);
  const byExternalId = new Map(
    components.map((component) => [component.externalId, component])
  );
  assert.equal(byExternalId.get("reviewer")?.variants?.length, 1);
  assert.equal(
    Object.hasOwn(byExternalId.get("planner") ?? {}, "variants"),
    false,
    "an unrelated identity gains no variants"
  );
});

test("ISS-5029: states `variantsTruncated: false` when no cap bound", async () => {
  const { prisma } = fakePrisma(
    [componentRow()],
    [
      versionRow({ content_hash: "hash-primary", content: "PRIMARY BODY" }),
      versionRow({ content_hash: "hash-variant", content: "VARIANT BODY" }),
    ]
  );
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.equal(component.variants?.length, 1);
  assert.equal(
    component.variantsTruncated,
    false,
    "an untruncated component must state the negative, not claim truncation"
  );
  assert.equal(
    Object.hasOwn(component, "variantsTruncatedReason"),
    false,
    "the reason rides only with `true`"
  );
});

test("ISS-5029: states `variantsTruncated: false` when the component has no retained revisions", async () => {
  const { prisma } = fakePrisma(
    [componentRow()],
    [versionRow({ content_hash: "hash-primary", content: "PRIMARY BODY" })]
  );
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.equal(component.variantsTruncated, false);
});

test("ISS-5029: sets `variantsTruncated` when the per-family ENTRY cap binds", async () => {
  const versions = Array.from(
    { length: SYNCED_COMPONENT_VARIANTS_MAX + 1 },
    (_, index) =>
      versionRow({ content_hash: `hash-${index}`, content: `body-${index}` })
  );
  const { prisma } = fakePrisma([componentRow()], versions);
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.equal(component.variants?.length, SYNCED_COMPONENT_VARIANTS_MAX);
  assert.equal(component.variantsTruncated, true);
  assert.equal(
    component.variantsTruncatedReason,
    SyncedComponentVariantsTruncatedReason.FamilyCap
  );
});

test("ISS-5029: sets `variantsTruncated` when the SQL rank cap binds even though the entry cap alone would not", async () => {
  const versions = [
    versionRow({ content_hash: "hash-primary", content: "PRIMARY BODY" }),
    ...Array.from({ length: SYNCED_COMPONENT_VARIANTS_MAX + 3 }, (_, index) =>
      versionRow({ content_hash: `hash-${index}`, content: `body-${index}` })
    ),
  ];
  const { prisma } = fakePrisma([componentRow()], versions);
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.equal(component.variantsTruncated, true);
  assert.equal(
    component.variantsTruncatedReason,
    SyncedComponentVariantsTruncatedReason.FamilyCap
  );
});

test("ISS-5029: sets `variantsTruncated` when the serialized-byte budget binds", async () => {
  const big = "x".repeat(
    Math.floor(SYNCED_COMPONENT_VARIANTS_MAX_SERIALIZED_BYTES * 0.9)
  );
  const { prisma } = fakePrisma(
    [componentRow()],
    [
      versionRow({ content_hash: "hash-a", content: big }),
      versionRow({ content_hash: "hash-b", content: big }),
    ]
  );
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
  assert.equal(component.variants?.length, 1);
  assert.equal(component.variantsTruncated, true);
  assert.equal(
    component.variantsTruncatedReason,
    SyncedComponentVariantsTruncatedReason.ByteBudget
  );
});

test("ISS-5029: a rank-capped family that ALSO stops on budget keeps the stronger family-cap reason", async () => {
  const big = "x".repeat(
    Math.floor(SYNCED_COMPONENT_VARIANTS_MAX_SERIALIZED_BYTES * 0.9)
  );
  const versions = Array.from(
    { length: SYNCED_COMPONENT_VARIANTS_MAX + 3 },
    (_, index) => versionRow({ content_hash: `hash-${index}`, content: big })
  );
  const { prisma } = fakePrisma([componentRow()], versions);
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);

  assert.equal(component.variants?.length, 1);
  assert.equal(component.variantsTruncated, true);
  assert.equal(
    component.variantsTruncatedReason,
    SyncedComponentVariantsTruncatedReason.FamilyCap
  );
});

const SKIPPED_ANYWAY_TRAILERS = [
  { content: "PRIMARY BODY", content_hash: "hash-primary", label: "PRIMARY" },
  { content: null, content_hash: "hash-null", label: "NULL-body" },
] as const;

for (const trailer of SKIPPED_ANYWAY_TRAILERS) {
  test(`ISS-5029: a trailing ${trailer.label} row is not a dropped revision`, async () => {
    const versions = [
      ...Array.from({ length: SYNCED_COMPONENT_VARIANTS_MAX }, (_, index) =>
        versionRow({ content_hash: `hash-${index}`, content: `body-${index}` })
      ),
      versionRow({
        content: trailer.content,
        content_hash: trailer.content_hash,
      }),
    ];
    const { prisma } = fakePrisma([componentRow()], versions);
    const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);
    assert.equal(component.variants?.length, SYNCED_COMPONENT_VARIANTS_MAX);
    assert.equal(
      component.variantsTruncated,
      false,
      "a row that is skipped anyway must not be reported as truncation"
    );
    assert.equal(
      Object.hasOwn(component, "variantsTruncatedReason"),
      false,
      "no cap bound, so no reason rides along"
    );
  });
}

test("ISS-5029: a NULL-body row parked at the PROBE rank is not a dropped revision either", async () => {
  const versions = [
    versionRow({ content_hash: "hash-primary", content: "PRIMARY BODY" }),
    ...Array.from({ length: SYNCED_COMPONENT_VARIANTS_MAX }, (_, index) =>
      versionRow({ content_hash: `hash-${index}`, content: `body-${index}` })
    ),
    versionRow({ content_hash: "hash-null", content: null }),
  ];
  const { prisma } = fakePrisma([componentRow()], versions);
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);

  assert.equal(component.variants?.length, SYNCED_COMPONENT_VARIANTS_MAX);
  assert.equal(
    component.variantsTruncated,
    false,
    "a row that could never ship must not be ranked, at any rank"
  );
});

test("ISS-5029: the ranking pass admits only rows that could actually ship", async () => {
  const { prisma, versionQueries } = fakePrisma(
    [componentRow()],
    [versionRow({ content_hash: "hash-variant", content: "VARIANT BODY" })]
  );
  await loadSyncedComponentRows(prisma, ["cmp-1"]);

  const [identityQuery] = versionQueries;
  assert.ok(
    RANKS_ELIGIBLE_ROWS_ONLY_RE.test(identityQuery ?? ""),
    "the ranking pass must exclude rows the packing loop skips anyway"
  );
  assert.ok(identityQuery?.includes("content_hash <> ''"));
  assert.equal(
    SELECTS_CONTENT_COLUMN_RE.test(identityQuery ?? ""),
    false,
    "eligibility is a predicate, not a projection"
  );
});

test("ISS-5029: the truncation probe reads one identity past the cap and never fetches its body", async () => {
  const versions = Array.from(
    { length: SYNCED_COMPONENT_VARIANTS_MAX + 6 },
    (_, index) =>
      versionRow({ content_hash: `hash-${index}`, content: `body-${index}` })
  );
  const { prisma, versionQueries } = fakePrisma([componentRow()], versions);
  await loadSyncedComponentRows(prisma, ["cmp-1"]);
  const [identityQuery, bodyQuery] = versionQueries;
  assert.equal(
    SELECTS_CONTENT_COLUMN_RE.test(identityQuery ?? ""),
    false,
    "the ranking pass must still not select the body column"
  );
  const bodyPredicates = (bodyQuery?.match(/component_kind = \$/g) ?? [])
    .length;
  assert.equal(
    bodyPredicates,
    SYNCED_COMPONENT_VARIANTS_MAX + 1,
    "pass 2 must fetch bodies for the capped set only, never the probe row"
  );
});

test("ISS-5029: truncation is per family — an untruncated sibling in the same batch stays unmarked", async () => {
  const versions = [
    ...Array.from({ length: SYNCED_COMPONENT_VARIANTS_MAX + 1 }, (_, index) =>
      versionRow({
        component_key: "reviewer",
        content_hash: `hash-${index}`,
        content: `body-${index}`,
      })
    ),
    versionRow({ component_key: "planner", content_hash: "hash-planner-var" }),
  ];
  const { prisma } = fakePrisma(
    [
      componentRow(),
      componentRow({
        id: "cmp-2",
        external_id: "planner",
        component_key: "planner",
        content_hash: "hash-planner",
      }),
    ],
    versions
  );
  const components = await loadSyncedComponentRows(prisma, ["cmp-1", "cmp-2"]);
  const byExternalId = new Map(
    components.map((component) => [component.externalId, component])
  );
  assert.equal(byExternalId.get("reviewer")?.variantsTruncated, true);
  assert.equal(
    byExternalId.get("planner")?.variantsTruncated,
    false,
    "an unrelated identity must not inherit the marker"
  );
});

test("ISS-5029: a capped family whose bodies all vanish between the two passes is still reported truncated", async () => {
  const versions = Array.from(
    { length: SYNCED_COMPONENT_VARIANTS_MAX + 6 },
    (_, index) =>
      versionRow({ content_hash: `hash-${index}`, content: `body-${index}` })
  );
  const { prisma } = fakePrismaWithVanishingBodies([componentRow()], versions);
  const [component] = await loadSyncedComponentRows(prisma, ["cmp-1"]);

  assert.equal(
    Object.hasOwn(component, "variants"),
    false,
    "no body survived, so nothing ships"
  );
  assert.equal(component.variantsTruncated, true);
});

function fakePrismaWithVanishingBodies(
  components: ComponentRow[],
  versions: VersionRow[]
): { prisma: DesktopPrisma } {
  let versionQueryCount = 0;
  const reader = {
    $queryRawUnsafe: (sql: string, ..._params: unknown[]) => {
      if (sql.includes("FROM agent_component_versions")) {
        versionQueryCount += 1;
        return Promise.resolve(versionQueryCount === 1 ? versions : []);
      }
      return Promise.resolve(components);
    },
  };
  const prisma = {
    read: (fn: (client: unknown) => Promise<unknown>) =>
      Promise.resolve().then(() => fn(reader)),
  } as unknown as DesktopPrisma;
  return { prisma };
}

function isRankableVersionRow(row: VersionRow): boolean {
  const contentHash = row.content_hash;
  return (
    row.content !== null &&
    row.content !== undefined &&
    typeof contentHash === "string" &&
    contentHash.length > 0
  );
}

function rawUsageDigest(body: string): string {
  return computeDefinitionHash({
    frontmatter: "",
    body,
    kind: AgentComponentKind.Skill,
  }).definitionHash;
}
