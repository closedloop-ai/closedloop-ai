// @vitest-environment node
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanFiles } from "../scripts/check-story-rules.mjs";
import {
  findLocalComponentCopies,
  findNonLiteralOptions,
  findNoopHandlers,
  findPreviewOutsideLabs,
  isFrozenStoryFile,
  parseSource,
  StoryRule,
} from "../scripts/story-rules-scan.mjs";

const parse = (text: string) => parseSource("fixture.stories.tsx", text);
const rulesOf = (findings: { rule: string }[]) =>
  findings.map((finding) => finding.rule);

describe("no-op handlers", () => {
  it("flags an arrow returning undefined given to an on* prop", () => {
    const findings = findNoopHandlers(
      parse("const a = <Menu onAddField={() => undefined} />;")
    );
    expect(rulesOf(findings)).toEqual([StoryRule.NoopHandler]);
    expect(findings[0].message).toContain("onAddField");
  });

  it("flags an empty block and void 0 given to handler-named properties", () => {
    const findings = findNoopHandlers(
      parse(
        "const a = { toggleTag: () => {}, setDate: () => void 0, onOpen: function () {} };"
      )
    );
    expect(findings).toHaveLength(3);
  });

  it("passes a handler that changes state", () => {
    expect(
      findNoopHandlers(
        parse("const a = <Menu onAddField={() => setCount((n) => n + 1)} />;")
      )
    ).toEqual([]);
  });

  it("passes a stub of a browser API and a cleanup return, which are not handler slots", () => {
    expect(
      findNoopHandlers(
        parse(
          "const media = { addEventListener: () => undefined };\nfunction restore() { return () => undefined; }"
        )
      )
    ).toEqual([]);
  });
});

describe("argType options", () => {
  const withOptions = (options: string) =>
    parse(
      `const meta = { argTypes: { state: { control: "select", options: ${options} } } };`
    );

  it("flags Object.values, an identifier and a spread", () => {
    for (const options of [
      "Object.values(MutationState)",
      "STATES",
      "[null, ...STATES]",
    ]) {
      expect(rulesOf(findNonLiteralOptions(withOptions(options)))).toEqual([
        StoryRule.NonLiteralOptions,
      ]);
    }
  });

  it("passes an array of literals", () => {
    expect(
      findNonLiteralOptions(
        withOptions('["idle", "pending", null, 2, -1, true]')
      )
    ).toEqual([]);
  });

  it("passes an argType with no options list", () => {
    expect(
      findNonLiteralOptions(
        parse('const meta = { argTypes: { x: { control: "text" } } };')
      )
    ).toEqual([]);
  });
});

describe("the preview tag", () => {
  const story = (title: string, tags: string) =>
    parse(
      [
        `const meta = { title: "${title}", tags: ["stable"] };`,
        "export default meta;",
        `export const Default = { tags: ${tags} };`,
      ].join("\n")
    );

  it("flags preview on a story outside Labs", () => {
    expect(
      rulesOf(
        findPreviewOutsideLabs(
          story(
            "Composites/Shared/Artifact List/Thing",
            '["!stable", "preview"]'
          )
        )
      )
    ).toEqual([StoryRule.PreviewOutsideLabs]);
  });

  it("flags preview set in the meta outside Labs", () => {
    const sourceFile = parse(
      'const meta = { title: "Surfaces/Artifacts/Thing", tags: ["preview"] };\nexport default meta;'
    );
    expect(rulesOf(findPreviewOutsideLabs(sourceFile))).toEqual([
      StoryRule.PreviewOutsideLabs,
    ]);
  });

  it("passes preview under Labs", () => {
    expect(
      findPreviewOutsideLabs(
        story("Surfaces/Labs/Documents/Thing", '["!stable", "preview"]')
      )
    ).toEqual([]);
  });

  it("passes preview on the Documents and Issues pages under Artifacts", () => {
    for (const title of [
      "Surfaces/Artifacts/Documents/Document Detail",
      "Composites/Artifacts/Issues/Issue Detail/Toolbar",
    ]) {
      expect(
        findPreviewOutsideLabs(story(title, '["!stable", "preview"]'))
      ).toEqual([]);
    }
    expect(
      rulesOf(
        findPreviewOutsideLabs(
          story("Surfaces/Artifacts/Sessions/Thing", '["!stable", "preview"]')
        )
      )
    ).toEqual([StoryRule.PreviewOutsideLabs]);
  });

  const flagKeys = new Set(["projects-portable-surface"]);
  const withReason = (reason: string) =>
    parse(
      [
        reason,
        'const meta = { title: "Composites/Your Teams/Project Detail/Thing", tags: ["preview"] };',
        "export default meta;",
        "export const Default = {};",
      ].join("\n")
    );

  it("passes preview outside Labs with a reason naming a defined flag key", () => {
    for (const reason of [
      "// Preview: projects-portable-surface is off in production.",
      "/* Preview: `projects-portable-surface` is off in production */",
    ]) {
      expect(findPreviewOutsideLabs(withReason(reason), flagKeys)).toEqual([]);
    }
  });

  it("flags a reason naming a key no shipped flag uses, and the tag it fails to justify", () => {
    const findings = findPreviewOutsideLabs(
      withReason("// Preview: projects-portable-surfaces is off in production"),
      flagKeys
    );
    expect(rulesOf(findings)).toEqual([
      StoryRule.PreviewOutsideLabs,
      StoryRule.PreviewOutsideLabs,
    ]);
    expect(findings[0].message).toContain("projects-portable-surfaces");
  });

  it("flags the unknown key beside a known one, and not the tag the known one justifies", () => {
    const findings = findPreviewOutsideLabs(
      withReason(
        [
          "// Preview: projects-portable-surface is off in production",
          "// Preview: projects-portable-surfaces is off in production",
        ].join("\n")
      ),
      flagKeys
    );
    expect(findings.map(({ rule, line }) => ({ rule, line }))).toEqual([
      { rule: StoryRule.PreviewOutsideLabs, line: 2 },
    ]);
    expect(findings[0].message).toContain("projects-portable-surfaces");
  });

  it("does not read a reason in another wording, or one inside a story body", () => {
    expect(
      rulesOf(
        findPreviewOutsideLabs(
          withReason("// Preview because projects-portable-surface is off"),
          flagKeys
        )
      )
    ).toEqual([StoryRule.PreviewOutsideLabs]);
    const inBody = parse(
      [
        'const meta = { title: "Composites/Shared/Thing", tags: ["preview"] };',
        "export default meta;",
        "export const Default = {",
        "  // Preview: projects-portable-surface is off in production",
        "  args: {},",
        "};",
      ].join("\n")
    );
    expect(rulesOf(findPreviewOutsideLabs(inBody, flagKeys))).toEqual([
      StoryRule.PreviewOutsideLabs,
    ]);
  });

  it("passes stable and experimental outside Labs", () => {
    expect(
      findPreviewOutsideLabs(
        story("Composites/Shared/Thing", '["experimental"]')
      )
    ).toEqual([]);
  });
});

describe("a story-side copy of a live component", () => {
  const live = new Set(["GridTableV2CardList", "GridTableV2"]);

  it("flags a re-definition of a live component's name", () => {
    const findings = findLocalComponentCopies(
      parse("export function GridTableV2CardList() { return <div />; }"),
      live
    );
    expect(rulesOf(findings)).toEqual([StoryRule.LocalComponentCopy]);
  });

  it("flags a Frozen-prefixed copy that does not import the live one", () => {
    const findings = findLocalComponentCopies(
      parse("export const FrozenGridTableV2 = () => <div />;"),
      live
    );
    expect(rulesOf(findings)).toEqual([StoryRule.LocalComponentCopy]);
  });

  it("passes a wrapper that imports and renders the live component", () => {
    expect(
      findLocalComponentCopies(
        parse(
          'import { GridTableV2 } from "@repo/design-system/components/ui/grid-table-v2";\nexport function FrozenGridTableV2(props) { return <GridTableV2 {...props} />; }'
        ),
        live
      )
    ).toEqual([]);
  });

  it("passes a component whose name no live component has", () => {
    expect(
      findLocalComponentCopies(
        parse("export function StoryHarness() { return <div />; }"),
        live
      )
    ).toEqual([]);
  });
});

describe("frozen v1.0 files", () => {
  it("reads a meta tagged deprecated as frozen", () => {
    expect(
      isFrozenStoryFile(
        parse(
          'const meta = { title: "Composites v1.0/X", tags: ["deprecated"] };\nexport default meta;'
        )
      )
    ).toBe(true);
  });

  it("does not read a stable meta as frozen", () => {
    expect(
      isFrozenStoryFile(
        parse(
          'const meta = { title: "Composites/X", tags: ["stable"] };\nexport default meta;'
        )
      )
    ).toBe(false);
  });
});

describe("a collected .stories.jsx file", () => {
  it("has its preview tag outside Labs reported", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "story-rules-jsx-"));
    const file = path.join(dir, "thing.stories.jsx");
    writeFileSync(
      file,
      [
        'const meta = { title: "Composites/Shared/Thing", tags: ["stable"] };',
        "export default meta;",
        'export const Default = { tags: ["!stable", "preview"] };',
        "",
      ].join("\n")
    );
    expect(rulesOf(scanFiles([file], new Set()))).toEqual([
      StoryRule.PreviewOutsideLabs,
    ]);
  });
});
