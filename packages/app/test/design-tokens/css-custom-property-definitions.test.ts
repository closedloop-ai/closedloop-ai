import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const APP_ROOT = path.resolve(import.meta.dirname, "..", "..");
const DESIGN_SYSTEM_GLOBALS = path.resolve(
  APP_ROOT,
  "..",
  "design-system",
  "styles",
  "globals.css"
);

const SCOPED_PROPERTIES: Readonly<Record<string, string>> = {
  "--sd3-cmts-w": ".sd3",
  "--sd3-sticky-clearance": ".sd3",
  "--sd3-bars2-height": ".sd3-bars2-wrap",
  "--sd3-bars2-inner-height": ".sd3-bars2-wrap",
  "--sd3-bars2-pad-top": ".sd3-bars2-wrap",
  "--sd3-bars2-rule": ".sd3-bars2-wrap",
};

const VAR_REFERENCE_WITHOUT_FALLBACK = /var\(\s*(--[\w-]+)\s*\)/g;

const RADIUS_FULL_DECLARATION = /^\s*--radius-full\s*:\s*([^;]+);/m;

const CSS_RULE = /([^{}]+)\{([^{}]*)\}/g;

const BORDER_RADIUS_DECLARATION = /(?:^|;)\s*border-radius\s*:\s*([^;}]+)/;

const CSS_COMMENT = /\/\*[\s\S]*?\*\//g;

const CUSTOM_PROPERTY_NAME = /^(--[\w-]+)\s*:/;

const GLOBAL_ROOT_SELECTOR = /^(:root|html|\*|::backdrop)$/;

const TRANSPARENT_AT_RULE = /^@(media|supports|layer|container|scope)\b/;

const THEME_AT_RULE = /^@theme\b/;

function readTailwindDefaultTheme(): string {
  const fromDesignSystem = createRequire(
    createRequire(path.join(APP_ROOT, "package.json")).resolve(
      "@repo/design-system/package.json"
    )
  );
  return readFileSync(
    fromDesignSystem.resolve("tailwindcss/theme.css"),
    "utf8"
  );
}

function stripComments(css: string): string {
  return css.replace(CSS_COMMENT, "");
}

function isGlobalScope(preludes: readonly string[]): boolean {
  for (let index = preludes.length - 1; index >= 0; index--) {
    const prelude = preludes[index];
    if (TRANSPARENT_AT_RULE.test(prelude)) {
      continue;
    }
    if (THEME_AT_RULE.test(prelude)) {
      return true;
    }
    return prelude
      .split(",")
      .some((part) => GLOBAL_ROOT_SELECTOR.test(part.trim()));
  }
  return false;
}

function collectDeclarations(css: string): {
  global: Set<string>;
  scoped: Map<string, Set<string>>;
} {
  const global = new Set<string>();
  const scoped = new Map<string, Set<string>>();
  const preludes: string[] = [];
  let buffer = "";

  const record = () => {
    const name = buffer.trim().match(CUSTOM_PROPERTY_NAME)?.[1];
    buffer = "";
    if (name === undefined) {
      return;
    }
    if (isGlobalScope(preludes)) {
      global.add(name);
      return;
    }
    const owner = preludes.at(-1)?.replace(/\s+/g, " ").trim() ?? "";
    const owners = scoped.get(name) ?? new Set<string>();
    owners.add(owner);
    scoped.set(name, owners);
  };

  for (const character of stripComments(css)) {
    if (character === "{") {
      preludes.push(buffer.trim());
      buffer = "";
    } else if (character === "}") {
      record();
      preludes.pop();
    } else if (character === ";") {
      record();
    } else {
      buffer += character;
    }
  }
  return { global, scoped };
}

describe("design-token custom properties", () => {
  const appStylesheets = readdirSync(APP_ROOT, {
    recursive: true,
    encoding: "utf8",
  })
    .filter(
      (entry) => entry.endsWith(".css") && !entry.includes("node_modules")
    )
    .map((entry) => path.join(APP_ROOT, entry))
    .sort();

  const globallyDeclared = new Set<string>();
  const scopedDeclarations = new Map<string, Set<string>>();
  for (const source of [
    ...appStylesheets.map((file) => readFileSync(file, "utf8")),
    readFileSync(DESIGN_SYSTEM_GLOBALS, "utf8"),
    readTailwindDefaultTheme(),
  ]) {
    const { global, scoped } = collectDeclarations(source);
    for (const name of global) {
      globallyDeclared.add(name);
    }
    for (const [name, owners] of scoped) {
      const merged = scopedDeclarations.get(name) ?? new Set<string>();
      for (const owner of owners) {
        merged.add(owner);
      }
      scopedDeclarations.set(name, merged);
    }
  }

  it("finds the app stylesheets it is meant to guard", () => {
    expect(appStylesheets.length).toBeGreaterThan(0);
    expect(globallyDeclared.has("--radius-sm")).toBe(true);
  });

  it("classifies a selector-local declaration as scoped, not global", () => {
    for (const [name, owner] of Object.entries(SCOPED_PROPERTIES)) {
      expect(globallyDeclared.has(name)).toBe(false);
      expect(Array.from(scopedDeclarations.get(name) ?? [])).toEqual([owner]);
    }
  });

  it("declares every custom property the app stylesheets consume without a fallback", () => {
    const unreachable = appStylesheets.flatMap((file) => {
      const css = stripComments(readFileSync(file, "utf8"));
      return Array.from(css.matchAll(VAR_REFERENCE_WITHOUT_FALLBACK))
        .map((match) => match[1])
        .filter(
          (name) => !(globallyDeclared.has(name) || name in SCOPED_PROPERTIES)
        )
        .map(
          (name) => `${path.relative(APP_ROOT, file)} consumes var(${name})`
        );
    });

    expect(Array.from(new Set(unreachable)).sort()).toEqual([]);
  });

  it("gives --radius-full the same value rounded-full compiles to", () => {
    const globals = stripComments(readFileSync(DESIGN_SYSTEM_GLOBALS, "utf8"));
    const declaration = globals.match(RADIUS_FULL_DECLARATION);

    expect(declaration?.[1].trim()).toBe("calc(infinity * 1px)");
    expect(globallyDeclared.has("--radius-full")).toBe(true);
  });

  it("rounds the status dot from the token, with only the surfaces that opt out", () => {
    const radii = appStylesheets.flatMap((file) => {
      const css = stripComments(readFileSync(file, "utf8"));
      return Array.from(css.matchAll(CSS_RULE))
        .filter(([, selector]) => selector.includes(".sd3-status-dot"))
        .flatMap(([, selector, body]) => {
          const declared = body.match(BORDER_RADIUS_DECLARATION);
          return declared == null
            ? []
            : [`${selector.trim()} → ${declared[1].trim()}`];
        });
    });

    expect(radii.sort()).toEqual([".sd3-status-dot → var(--radius-full)"]);
  });
});
