import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { slugify } from "../scripts/generate-docs-bundle-manifest-lib.mjs";
import { slugifyHeading } from "../src/renderer/components/help/help-slug.js";

const DIVERGENCE_REMEDY = [
  "`slugify` (scripts/generate-docs-bundle-manifest-lib.mjs) and `slugifyHeading`",
  "(src/renderer/components/help/help-slug.ts) are two copies of ONE contract and",
  "must be changed together. The generator persists this slug into the docs bundle",
  "at prebuild time; the Help reader recomputes it at read time and stamps it as the",
  "heading's DOM id. A divergence makes search-jump-to-heading land nowhere, with",
  "nothing else red.",
].join("\n");

const SLUG_CORPUS: readonly string[] = [
  "",
  " ",
  "   \t  ",
  "\n",
  "overview",
  "Overview",
  "OVERVIEW",
  "Getting Started",
  "gEtTiNg StArTeD",
  "  Leading spaces",
  "Trailing spaces   ",
  "  Both  ",
  "Collapsed     inner     whitespace",
  "Tab\tseparated",
  "Newline\nseparated",
  "Mixed \t\n whitespace \t run",
  "What's new?",
  "Why does this matter!",
  "(Parenthesised)",
  "Colon: and semicolon; here",
  "Quoted \"heading\" and 'single'",
  "Dots.and.periods.",
  "...leading dots",
  "trailing dots...",
  "slash/separated",
  "back\\slash",
  "under_scored",
  "plus+signs",
  "percent%signs",
  "at@signs",
  "hash#marks",
  "Sessions & Branches",
  "Q&A",
  "&",
  "& leading ampersand",
  "trailing ampersand &",
  "A&B&C",
  "already-hyphenated",
  "double--hyphen",
  "-leading-hyphen",
  "trailing-hyphen-",
  "- ",
  "spaced - hyphen",
  "1. Install",
  "Step 2",
  "v1.2.3",
  "2026 roadmap",
  "100%",
  "Café",
  "naïve",
  "日本語",
  "Ünicode Heading",
  "emoji 🚀 heading",
  "en–dash",
  "em—dash",
  "curly ‘quotes’ and “doubles”",
  "ﬁ ligature",
  " non-breaking space",
  "zero​width",
  "###",
  "!!!",
  "🚀",
  "。",
  "Configure the gateway",
  "The `--user-data` flag",
  "Using apps/desktop/scripts",
  "FAQ: why is my session Unknown?",
  "Troubleshooting — no sessions appear",
  "Set up `CSC_LINK` & `APPLE_ID`",
  "Known issues (2026)",
  "API reference: /v1/sessions",
];

describe("ISS-5303: the docs heading slug has one meaning, two implementations", () => {
  for (const input of SLUG_CORPUS) {
    test(`agrees on ${JSON.stringify(input)}`, () => {
      const generated = slugify(input);
      const rendered = slugifyHeading(input);

      assert.equal(
        generated,
        rendered,
        `${JSON.stringify(input)}: slugify -> ${JSON.stringify(generated)}, slugifyHeading -> ${JSON.stringify(rendered)}\n\n${DIVERGENCE_REMEDY}`
      );
    });
  }

  test("the corpus reaches both a non-empty slug and an empty one", () => {
    const slugs = SLUG_CORPUS.map((input) => slugify(input));

    assert.ok(
      slugs.some((slug) => slug.length > 0),
      "no corpus entry produces a non-empty slug"
    );
    assert.ok(
      slugs.some((slug) => slug.length === 0),
      "no corpus entry produces an empty slug"
    );
    assert.ok(
      slugs.some((slug) => slug.includes("-")),
      "no corpus entry produces a hyphenated slug"
    );
  });

  test("both produce the shape the Help reader's anchors depend on", () => {
    assert.equal(slugify("Sessions & Branches"), "sessions-branches");
    assert.equal(slugifyHeading("Sessions & Branches"), "sessions-branches");
    assert.equal(slugify("  What's new?  "), "whats-new");
    assert.equal(slugifyHeading("  What's new?  "), "whats-new");
    assert.equal(slugify("already-hyphenated"), "already-hyphenated");
    assert.equal(slugifyHeading("already-hyphenated"), "already-hyphenated");
    assert.equal(slugify("Café"), "caf");
    assert.equal(slugifyHeading("Café"), "caf");
  });
});
