import { describe, expect, it } from "vitest";
import { parseTypedArtifactSlug } from "../artifact-slug-parse.ts";
import { ARTIFACT_SLUG_PREFIXES } from "../artifact-slug-prefixes.ts";
import type { DocumentType } from "../document.ts";
import { SLUG_PREFIX_ALIASES, SlugPrefix } from "../slug-prefix.ts";

type TypeablePrefix = { documentType: DocumentType; prefix: SlugPrefix };

const TYPEABLE_PREFIXES: TypeablePrefix[] = Object.entries(
  ARTIFACT_SLUG_PREFIXES
).flatMap(([documentType, prefix]) =>
  prefix ? [{ documentType: documentType as DocumentType, prefix }] : []
);

const documentTypeForPrefix = (prefix: SlugPrefix): DocumentType | undefined =>
  TYPEABLE_PREFIXES.find((entry) => entry.prefix === prefix)?.documentType;

const ALL_ALIAS_PAIRS = Object.entries(SLUG_PREFIX_ALIASES).flatMap(
  ([canonicalPrefix, aliases]) =>
    (aliases ?? []).map((aliasPrefix) => ({
      aliasPrefix,
      canonicalPrefix: canonicalPrefix as SlugPrefix,
    }))
);

const REGISTERED_ALIAS_PAIR_COUNT = Object.values(SLUG_PREFIX_ALIASES).reduce(
  (total, aliases) => total + (aliases?.length ?? 0),
  0
);

const TYPEABLE_ALIAS_CASES = ALL_ALIAS_PAIRS.flatMap(
  ({ aliasPrefix, canonicalPrefix }) => {
    const documentType = documentTypeForPrefix(canonicalPrefix);
    return documentType ? [{ aliasPrefix, canonicalPrefix, documentType }] : [];
  }
);

const PARSEABLE_PREFIXES = new Set<SlugPrefix>([
  ...TYPEABLE_PREFIXES.map((entry) => entry.prefix),
  ...ALL_ALIAS_PAIRS.map((entry) => entry.aliasPrefix),
  ...ALL_ALIAS_PAIRS.map((entry) => entry.canonicalPrefix),
]);

const UNTYPEABLE_PREFIXES = Object.values(SlugPrefix).filter(
  (prefix) => !PARSEABLE_PREFIXES.has(prefix)
);

const [{ aliasPrefix: SAMPLE_PREFIX }] = ALL_ALIAS_PAIRS;

const MALFORMED_SHAPES = [
  `${SAMPLE_PREFIX}1952`,
  `${SAMPLE_PREFIX}-`,
  "-1952",
  "1952",
  `${SAMPLE_PREFIX}_1952`,
  `${SAMPLE_PREFIX}-19a2`,
  `${SAMPLE_PREFIX}-1952-3`,
  `${SAMPLE_PREFIX}9-1952`,
  ` ${SAMPLE_PREFIX}-1952`,
  `${SAMPLE_PREFIX}-1952 `,
  `${SAMPLE_PREFIX}-1952\n`,
];

describe("parseTypedArtifactSlug", () => {
  it("derives non-empty case sets from the slug SSOTs", () => {
    expect(TYPEABLE_PREFIXES.length).toBeGreaterThan(0);
    expect(TYPEABLE_ALIAS_CASES.length).toBeGreaterThan(0);
    expect(ALL_ALIAS_PAIRS).toHaveLength(REGISTERED_ALIAS_PAIR_COUNT);
    expect(REGISTERED_ALIAS_PAIR_COUNT).toBeGreaterThan(0);
    expect(UNTYPEABLE_PREFIXES).toEqual(
      expect.arrayContaining([
        SlugPrefix.Project,
        SlugPrefix.Workflow,
        SlugPrefix.Session,
      ])
    );
  });

  it.each(TYPEABLE_PREFIXES)(
    "resolves the canonical $prefix- prefix to $documentType with both slugs identical",
    ({ documentType, prefix }) => {
      expect(parseTypedArtifactSlug(`${prefix}-1952`)).toEqual({
        canonicalSlug: `${prefix}-1952`,
        documentType,
        identitySlug: `${prefix}-1952`,
      });
    }
  );

  it.each(ALL_ALIAS_PAIRS)(
    "resolves $aliasPrefix-1952 exactly as its $canonicalPrefix- canonical does, apart from its own addressable slug",
    ({ aliasPrefix, canonicalPrefix }) => {
      const canonical = parseTypedArtifactSlug(`${canonicalPrefix}-1952`);

      expect(parseTypedArtifactSlug(`${aliasPrefix}-1952`)).toEqual(
        canonical === null
          ? null
          : { ...canonical, canonicalSlug: `${aliasPrefix}-1952` }
      );
    }
  );

  it.each(TYPEABLE_ALIAS_CASES)(
    "folds the $aliasPrefix- alias onto $documentType while keeping its own addressable slug",
    ({ aliasPrefix, canonicalPrefix, documentType }) => {
      expect(parseTypedArtifactSlug(`${aliasPrefix}-1952`)).toEqual({
        canonicalSlug: `${aliasPrefix}-1952`,
        documentType,
        identitySlug: `${canonicalPrefix}-1952`,
      });
    }
  );

  it.each(TYPEABLE_ALIAS_CASES)(
    "gives $aliasPrefix-1952 and $canonicalPrefix-1952 one shared identity but distinct addressable slugs",
    ({ aliasPrefix, canonicalPrefix }) => {
      const alias = parseTypedArtifactSlug(`${aliasPrefix}-1952`);
      const canonical = parseTypedArtifactSlug(`${canonicalPrefix}-1952`);

      expect(alias?.identitySlug).toBe(canonical?.identitySlug);
      expect(alias?.canonicalSlug).toBe(`${aliasPrefix}-1952`);
      expect(canonical?.canonicalSlug).toBe(`${canonicalPrefix}-1952`);
      expect(alias?.canonicalSlug).not.toBe(alias?.identitySlug);
    }
  );

  it.each(TYPEABLE_ALIAS_CASES)(
    "upper-cases a lowercase $aliasPrefix- branch-name slug in BOTH returned slugs",
    ({ aliasPrefix, canonicalPrefix, documentType }) => {
      expect(
        parseTypedArtifactSlug(`${aliasPrefix.toLowerCase()}-1952`)
      ).toEqual({
        canonicalSlug: `${aliasPrefix}-1952`,
        documentType,
        identitySlug: `${canonicalPrefix}-1952`,
      });
    }
  );

  it.each(TYPEABLE_PREFIXES)(
    "upper-cases a lowercase canonical $prefix- slug in BOTH returned slugs",
    ({ documentType, prefix }) => {
      expect(parseTypedArtifactSlug(`${prefix.toLowerCase()}-7`)).toEqual({
        canonicalSlug: `${prefix}-7`,
        documentType,
        identitySlug: `${prefix}-7`,
      });
    }
  );

  it("normalizes a mixed-case prefix", () => {
    expect(parseTypedArtifactSlug("PrD-7")).toEqual({
      canonicalSlug: `${SlugPrefix.Prd}-7`,
      documentType: documentTypeForPrefix(SlugPrefix.Prd),
      identitySlug: `${SlugPrefix.Prd}-7`,
    });
  });

  it("preserves leading-zero digits verbatim in both slugs", () => {
    const [{ aliasPrefix, canonicalPrefix, documentType }] =
      TYPEABLE_ALIAS_CASES;

    expect(parseTypedArtifactSlug(`${aliasPrefix}-0042`)).toEqual({
      canonicalSlug: `${aliasPrefix}-0042`,
      documentType,
      identitySlug: `${canonicalPrefix}-0042`,
    });
  });

  it.each(UNTYPEABLE_PREFIXES)(
    "returns null for the untypeable %s- prefix",
    (prefix) => {
      expect(parseTypedArtifactSlug(`${prefix}-1952`)).toBeNull();
      expect(parseTypedArtifactSlug(`${prefix.toLowerCase()}-1952`)).toBeNull();
    }
  );

  it("returns null for a well-formed slug with an unknown prefix", () => {
    expect(parseTypedArtifactSlug("XYZ-1952")).toBeNull();
  });

  it.each([
    { label: "null", slug: null },
    { label: "undefined", slug: undefined },
    { label: "an empty string", slug: "" },
  ])("returns null for $label", ({ slug }) => {
    expect(parseTypedArtifactSlug(slug)).toBeNull();
  });

  it.each(MALFORMED_SHAPES)(
    "returns null for the non-typed shape %j",
    (slug) => {
      expect(parseTypedArtifactSlug(slug)).toBeNull();
    }
  );
});
