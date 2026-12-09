// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyBaseline,
  checkBaselineShrinks,
  viewportFindings,
} from "../scripts/check-story-rules.mjs";
import { parseSource } from "../scripts/story-rules-scan.mjs";
import {
  BUILT_IN_VIEWPORTS,
  findUnregisteredViewports,
  PREVIEW_CONFIG_PATH,
  registeredViewportNames,
  UNREGISTERED_VIEWPORT_RULE,
  viewportRequests,
} from "../scripts/story-rules-viewport.mjs";

const STORY_A = "apps/storybook/stories/a.stories.tsx";
const STORY_B = "apps/storybook/stories/b.stories.tsx";
const PHONE = "390-844";
const TABLET_PORTRAIT = "768-1024";
const BUILT_IN_NAMES = ["mobile1", "mobile2", "tablet", "desktop"];
const DIRECTORY_PREFIX = /^.*\//;

const parse = (text: string) => parseSource("fixture.stories.tsx", text);
const findIn = (text: string, previewNames = new Set<string>()) =>
  findUnregisteredViewports(parse(text), {
    relativePath: STORY_A,
    previewNames,
  });
const namesOf = (findings: { key: string }[]) =>
  findings.map((finding) => finding.key.split("#")[1]);

describe("viewport requests", () => {
  it("rejects a literal globals.viewport.value nobody registered", () => {
    const findings = findIn(
      `export const Narrow = { globals: { viewport: { value: "${PHONE}" } } };`
    );
    expect(findings.map((f) => f.rule)).toEqual([UNREGISTERED_VIEWPORT_RULE]);
    expect(namesOf(findings)).toEqual([PHONE]);
  });

  it("rejects a parameters.viewport.defaultViewport bound to a local const", () => {
    const findings = findIn(
      [
        `const TABLET = "${TABLET_PORTRAIT}" as const;`,
        "export const Tablet = { parameters: { viewport: { defaultViewport: TABLET } } };",
      ].join("\n")
    );
    expect(namesOf(findings)).toEqual([TABLET_PORTRAIT]);
  });

  it("rejects both spellings through a local const and a template literal", () => {
    const findings = findIn(
      [
        `const PHONE_VIEWPORT = "${PHONE}";`,
        "export const A = { globals: { viewport: { value: PHONE_VIEWPORT } } };",
        `export const B = { globals: { viewport: { value: \`${TABLET_PORTRAIT}\` } } };`,
      ].join("\n")
    );
    expect(namesOf(findings)).toEqual([PHONE, TABLET_PORTRAIT]);
  });

  it("names the story path, the requested name and both remedies", () => {
    const [finding] = findIn(
      `export const Narrow = { globals: { viewport: { value: "${PHONE}" } } };`
    );
    expect(finding.message).toContain(STORY_A);
    expect(finding.message).toContain(`\`${PHONE}\``);
    expect(finding.message).toContain(BUILT_IN_VIEWPORTS.join(", "));
    expect(finding.message).toContain("parameters.viewport.options");
    expect(finding.message).toContain(PREVIEW_CONFIG_PATH);
    expect(finding.line).toBe(1);
  });

  it("lists exactly the four built-in names", () => {
    expect(BUILT_IN_VIEWPORTS).toEqual(BUILT_IN_NAMES);
  });

  it("passes every built-in, mobile2 included", () => {
    for (const name of BUILT_IN_NAMES) {
      expect(
        findIn(
          `export const A = { globals: { viewport: { value: "${name}" } }, parameters: { viewport: { defaultViewport: "${name}" } } };`
        )
      ).toEqual([]);
    }
  });

  it("passes a custom name registered in the same file's options", () => {
    expect(
      findIn(
        [
          `const PHONE_ID = "${PHONE}";`,
          "export const A = {",
          "  globals: { viewport: { value: PHONE_ID } },",
          "  parameters: { viewport: { options: { [PHONE_ID]: { name: 'Phone', styles: {} } } } },",
          "};",
          `export const B = { parameters: { viewport: { options: { "${TABLET_PORTRAIT}": {} }, defaultViewport: "${TABLET_PORTRAIT}" } } };`,
        ].join("\n")
      )
    ).toEqual([]);
  });

  it("passes a custom name registered in the preview", () => {
    const preview = parseSource(
      "preview.tsx",
      `const preview = { parameters: { viewport: { options: { "${PHONE}": {} } } } };`
    );
    expect(
      findIn(
        `export const A = { globals: { viewport: { value: "${PHONE}" } } };`,
        registeredViewportNames(preview)
      )
    ).toEqual([]);
  });

  it("reads the preview's initialGlobals as a request", () => {
    const preview = parseSource(
      "preview.tsx",
      `const preview = { initialGlobals: { viewport: { value: "${PHONE}" } } };`
    );
    expect(viewportRequests(preview).map((r) => r.name)).toEqual([PHONE]);
  });

  it("ignores a value key that is not under globals.viewport", () => {
    expect(
      findIn(
        `const a = { args: { value: "${PHONE}" }, parameters: { viewport: { value: "${PHONE}" } }, globals: { theme: { value: "${PHONE}" } } };`
      )
    ).toEqual([]);
  });

  it("reads an empty name as no request, as addon-vitest does", () => {
    const findings = findIn(
      [
        'const NONE = "";',
        'export const A = { globals: { viewport: { value: "" } } };',
        "export const B = { parameters: { viewport: { defaultViewport: NONE } } };",
        `export const C = { globals: { viewport: { value: "${PHONE}" } } };`,
      ].join("\n")
    );
    expect(namesOf(findings)).toEqual([PHONE]);
  });

  it("does not read a name imported from another module", () => {
    expect(
      findIn(
        'import { ID } from "./ids";\nexport const A = { globals: { viewport: { value: ID } } };'
      )
    ).toEqual([]);
  });

  it("reads a const object named as globals, once where it is written", () => {
    const findings = findIn(
      [
        `const NARROW = { viewport: { value: "${PHONE}" } };`,
        "export const A = { globals: NARROW };",
        "export const B = { globals: NARROW };",
      ].join("\n")
    );
    expect(namesOf(findings)).toEqual([PHONE]);
    expect(findings[0].line).toBe(1);
  });

  it("reads const objects named as parameters and as viewport", () => {
    const findings = findIn(
      [
        `const TABLET_PARAMS = { viewport: { defaultViewport: "${TABLET_PORTRAIT}" } } as const;`,
        `const PHONE_VIEWPORT = { value: "${PHONE}" };`,
        "export const A = { parameters: TABLET_PARAMS };",
        "export const B = { globals: { viewport: PHONE_VIEWPORT } };",
      ].join("\n")
    );
    expect(namesOf(findings)).toEqual([TABLET_PORTRAIT, PHONE]);
  });

  it("reads a const object named under initialGlobals", () => {
    const preview = parseSource(
      "preview.tsx",
      [
        `const START = { viewport: { value: "${PHONE}" } };`,
        "const preview = { initialGlobals: START };",
      ].join("\n")
    );
    expect(viewportRequests(preview).map((r) => r.name)).toEqual([PHONE]);
  });

  it("ignores a const object that is never named as globals or parameters", () => {
    expect(
      findIn(
        [
          `const NARROW = { viewport: { value: "${PHONE}" } };`,
          `const UNUSED = { viewport: { defaultViewport: "${TABLET_PORTRAIT}" } };`,
          "export const A = { args: NARROW, globals: { theme: UNUSED } };",
        ].join("\n")
      )
    ).toEqual([]);
  });

  it("registers options from a const object named as parameters", () => {
    expect(
      findIn(
        [
          `const VIEWPORTS = { viewport: { options: { "${PHONE}": {} } } };`,
          "export default { parameters: VIEWPORTS };",
          `export const A = { globals: { viewport: { value: "${PHONE}" } } };`,
        ].join("\n")
      )
    ).toEqual([]);
  });
});

describe("viewport findings on disk and the baseline", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });
  const writeTree = () => {
    const root = mkdtempSync(path.join(tmpdir(), "story-viewport-"));
    roots.push(root);
    const write = (name: string, lines: string[]) => {
      const file = path.join(root, name);
      writeFileSync(file, lines.join("\n"));
      return file;
    };
    const preview = write("preview.tsx", [
      "export default {",
      "  parameters: { viewport: { options: { registered: {} } } },",
      `  initialGlobals: { viewport: { value: "${TABLET_PORTRAIT}" } },`,
      "};",
    ]);
    const literal = write("literal.stories.tsx", [
      `export const A = { globals: { viewport: { value: "${PHONE}" } } };`,
      'export const R = { globals: { viewport: { value: "registered" } } };',
      `export const T = { parameters: { viewport: { defaultViewport: "${TABLET_PORTRAIT}" } } };`,
    ]);
    const hoisted = write("hoisted.stories.tsx", [
      `const NARROW = { viewport: { value: "${PHONE}" } };`,
      `const TABLET = { viewport: { defaultViewport: "${TABLET_PORTRAIT}" } };`,
      "export const B1 = { globals: NARROW };",
      "export const B2 = { globals: NARROW, parameters: TABLET };",
      `export const B3 = { globals: { viewport: { value: "${PHONE}" } } };`,
    ]);
    const helper = write("list-pattern-stories.tsx", [
      `export const narrow = { globals: { viewport: { value: "${PHONE}" } } };`,
    ]);
    const frozen = write("frozen.stories.tsx", [
      'export default { title: "Composites v1.0/Frozen", tags: ["deprecated"] };',
      `export const F = { globals: { viewport: { value: "${PHONE}" } } };`,
    ]);
    return { root, preview, files: [literal, hoisted, helper, frozen] };
  };
  const keysOf = (findings: { key: string }[]) =>
    findings.map((f) => f.key.replace(DIRECTORY_PREFIX, ""));

  it("keys literal and hoisted requests by file and name, and honours the preview's options", () => {
    const { preview, files } = writeTree();
    expect(keysOf(viewportFindings(files, preview))).toEqual([
      `literal.stories.tsx#${PHONE}`,
      `literal.stories.tsx#${TABLET_PORTRAIT}`,
      `hoisted.stories.tsx#${PHONE}`,
      `hoisted.stories.tsx#${TABLET_PORTRAIT}`,
      `hoisted.stories.tsx#${PHONE}`,
      `list-pattern-stories.tsx#${PHONE}`,
      `frozen.stories.tsx#${PHONE}`,
      `preview.tsx#${TABLET_PORTRAIT}`,
    ]);
  });

  it("reads a non-story helper beside the stories", () => {
    const { preview, files } = writeTree();
    const helper = files.filter((file) =>
      file.endsWith("list-pattern-stories.tsx")
    );
    expect(keysOf(viewportFindings(helper, preview))).toContain(
      `list-pattern-stories.tsx#${PHONE}`
    );
  });

  it("reads the preview's own requests", () => {
    const { preview } = writeTree();
    expect(keysOf(viewportFindings([], preview))).toEqual([
      `preview.tsx#${TABLET_PORTRAIT}`,
    ]);
  });

  it("reads a file tagged deprecated, so its requests go in the baseline", () => {
    const { preview, files } = writeTree();
    const frozen = files.filter((file) => file.endsWith("frozen.stories.tsx"));
    expect(keysOf(viewportFindings(frozen, preview))).toEqual([
      `frozen.stories.tsx#${PHONE}`,
      `preview.tsx#${TABLET_PORTRAIT}`,
    ]);
  });

  it("throws when the preview cannot be read, instead of skipping it", () => {
    const { root, files } = writeTree();
    expect(() =>
      viewportFindings(files, path.join(root, "missing-preview.tsx"))
    ).toThrow("missing-preview.tsx");
  });

  const finding = (file: string, line: number) => ({
    rule: UNREGISTERED_VIEWPORT_RULE,
    key: `${file}#${PHONE}`,
    line,
    message: "m",
  });
  const baseline = (rows: Record<string, number>) => ({
    rules: {
      [UNREGISTERED_VIEWPORT_RULE]: Object.fromEntries(
        Object.entries(rows).map(([key, count]) => [
          key,
          { count, introducedBy: ["#1"], owner: "owner unclear" },
        ])
      ),
    },
  });

  it("passes findings the baseline lists, per file", () => {
    expect(
      applyBaseline(
        [finding(STORY_A, 1), finding(STORY_B, 1), finding(STORY_B, 2)],
        baseline({ [`${STORY_A}#${PHONE}`]: 1, [`${STORY_B}#${PHONE}`]: 2 })
      )
    ).toEqual([]);
  });

  it("fails a request the baseline does not list, even when another file's row has room", () => {
    const errors = applyBaseline(
      [finding(STORY_A, 1), finding(STORY_B, 1)],
      baseline({ [`${STORY_A}#${PHONE}`]: 2 })
    );
    expect(errors.some((e) => e.includes(`${STORY_B}#${PHONE}:1`))).toBe(true);
  });

  it("fails a count above the row", () => {
    const errors = applyBaseline(
      [finding(STORY_A, 1), finding(STORY_A, 2)],
      baseline({ [`${STORY_A}#${PHONE}`]: 1 })
    );
    expect(errors[0]).toContain("2 found, 1 allowed");
  });

  it("fails a stale row above the real count", () => {
    const errors = applyBaseline(
      [finding(STORY_A, 1)],
      baseline({ [`${STORY_A}#${PHONE}`]: 3 })
    );
    expect(errors[0]).toContain("lower its count to 1");
  });

  it("fails a row that grew past the merge base once the base checks the rule", () => {
    const errors = checkBaselineShrinks(
      baseline({ [`${STORY_A}#${PHONE}`]: 2 }),
      baseline({ [`${STORY_A}#${PHONE}`]: 1 }),
      new Set([UNREGISTERED_VIEWPORT_RULE])
    );
    expect(errors).toHaveLength(1);
  });
});
