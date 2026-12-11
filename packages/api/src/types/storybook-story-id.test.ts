import { describe, expect, it } from "vitest";
import {
  storybookStoryIdFromParts,
  storybookStoryIdsFromCsfSource,
  storybookStoryNameFromExport,
} from "./storybook-story-id.ts";

// Expected values were produced by the pinned `storybook@10.6.4` CSF helpers
// (`storyNameFromExport`, `toId` in dist/_browser-chunks/chunk-NULBREPZ.js),
// so they are written as literals rather than derived from this module.
const STORYBOOK_10_6_4_IDS: readonly [string, string, string, string][] = [
  [
    "Primitives v1.0/Data Display/Badge",
    "ErrorVariant",
    "Error Variant",
    "primitives-v1-0-data-display-badge--error-variant",
  ],
  [
    "Design System/Button",
    "Primary",
    "Primary",
    "design-system-button--primary",
  ],
  [
    "Foo/Bar",
    "WithHTML2Content",
    "With HTML 2 Content",
    "foo-bar--with-html-2-content",
  ],
  ["A_b/c.d", "__private_thing", "Private Thing", "a-b-c-d--private-thing"],
  [
    "Sessions/Session Detail – Overview",
    "Default",
    "Default",
    "sessions-session-detail-overview--default",
  ],
  ["Foo", "V2Layout", "V 2 Layout", "foo--v-2-layout"],
  ["Foo", "ABTest", "AB Test", "foo--ab-test"],
];

describe("Storybook CSF id helpers", () => {
  it.each(STORYBOOK_10_6_4_IDS)(
    "matches storybook@10.6.4 for %s / %s",
    (title, exportName, storyName, id) => {
      expect(storybookStoryNameFromExport(exportName)).toBe(storyName);
      expect(storybookStoryIdFromParts(title, storyName)).toBe(id);
    }
  );

  it("returns null where Storybook would throw or the id is outside the accepted shape", () => {
    expect(storybookStoryIdFromParts("!!!", "Primary")).toBeNull();
    expect(storybookStoryIdFromParts("Button", "---")).toBeNull();
    expect(storybookStoryIdFromParts("Bouton/Été", "Primary")).toBeNull();
  });
});

describe("storybookStoryIdsFromCsfSource", () => {
  it("counts no export that sits inside a comment or a string", () => {
    const source = `const meta = { title: "Button" };
export default meta;
export const Primary = {};
/*
export const Removed = {};
*/
// export const Commented = {};
const docs = \`
export const InDocs = {};
\`;
`;
    expect(storybookStoryIdsFromCsfSource(source)).toEqual(["button--primary"]);
  });

  it("derives every named story export from a `const meta` literal title", () => {
    const source = `import type { Meta, StoryObj } from "@storybook/react";
const meta = {
  title: "Primitives v1.0/Data Display/Badge",
  args: { title: "Not the meta title", children: "x" },
  parameters: { layout: "centered" },
} satisfies Meta<typeof Badge>;

export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = { args: { title: "inner" } };
export const ErrorVariant: Story = {};
export function AllVariants() { return null; }
`;
    expect(storybookStoryIdsFromCsfSource(source)).toEqual([
      "primitives-v1-0-data-display-badge--default",
      "primitives-v1-0-data-display-badge--error-variant",
      "primitives-v1-0-data-display-badge--all-variants",
    ]);
  });

  it("reads an inline `export default {}` meta and prefers a literal meta id", () => {
    const inline = `export default { title: 'Design System/Button' };
export const Primary = {};`;
    expect(storybookStoryIdsFromCsfSource(inline)).toEqual([
      "design-system-button--primary",
    ]);
    const withId = `export default { title: "Design System/Button", id: "custom-button" };
export const Primary = {};`;
    expect(storybookStoryIdsFromCsfSource(withId)).toEqual([
      "custom-button--primary",
    ]);
    const quotedId = `export default { "title": "Design System/Button", 'id': "custom-button" };
export const Primary = {};`;
    expect(storybookStoryIdsFromCsfSource(quotedId)).toEqual([
      "custom-button--primary",
    ]);
  });

  it("ignores the exported meta binding and __namedExportsOrder", () => {
    const source = `export const meta = { title: "Card" };
export default meta;
export const Default = {};
export const __namedExportsOrder = ["Default"];`;
    expect(storybookStoryIdsFromCsfSource(source)).toEqual(["card--default"]);
  });

  it.each([
    [
      "no title (auto-title from the file path)",
      "const meta = { component: Badge };\nexport default meta;\nexport const Default = {};",
    ],
    [
      "a non-literal title",
      "const meta = { title: TITLE };\nexport default meta;\nexport const Default = {};",
    ],
    [
      "an interpolated title",
      [
        "const meta = { title: `Badge/$",
        "{x}` };\nexport default meta;\nexport const Default = {};",
      ].join(""),
    ],
    [
      "a title expression built from a literal",
      `const meta = { title: "Badge" + suffix };\nexport default meta;\nexport const Default = {};`,
    ],
    [
      "a non-literal id",
      `const meta = { title: "Badge", id: ID };\nexport default meta;\nexport const Default = {};`,
    ],
    [
      "a spread into meta",
      `const meta = { ...base, title: "Badge" };\nexport default meta;\nexport const Default = {};`,
    ],
    [
      "an excludeStories filter",
      `const meta = { title: "Badge", excludeStories: ["Default"] };\nexport default meta;\nexport const Default = {};`,
    ],
    [
      "a quoted excludeStories key",
      `const meta = { title: "Badge", "excludeStories": ["Default"] };\nexport default meta;\nexport const Default = {};`,
    ],
    [
      "an includeStories filter",
      `const meta = { title: "Badge", includeStories: /Def/ };\nexport default meta;\nexport const Default = {};`,
    ],
    [
      "no default export",
      `const meta = { title: "Badge" };\nexport const Default = {};`,
    ],
    [
      "an unterminated meta object",
      `const meta = { title: "Badge",\nexport default meta;`,
    ],
    [
      "an Edit fragment with stories but no meta",
      "export const Default: Story = { args: {} };",
    ],
  ])("derives nothing for %s", (_name, source) => {
    expect(storybookStoryIdsFromCsfSource(source)).toEqual([]);
  });
});
