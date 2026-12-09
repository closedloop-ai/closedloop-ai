import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { A11yTheme, parseCssColor } from "./contrast";

const GLOBALS_CSS_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../design-system/styles/globals.css"
);

const THEME_BLOCK_SELECTORS = {
  [A11yTheme.Light]: ":root",
  [A11yTheme.Dark]: ".dark",
} as const;

const CUSTOM_PROPERTY_PATTERN =
  /^\s*(?<name>--[a-z0-9-]+)\s*:\s*(?<value>[^;]+);\s*$/i;
const VAR_REFERENCE_PATTERN = /^var\(\s*(?<name>--[a-z0-9-]+)\s*\)$/i;
const COLOR_MIX_WITH_TRANSPARENT_PATTERN =
  /^color-mix\(\s*in\s+[a-z0-9-]+\s*,\s*(?<color>.+?)\s+(?<percent>[\d.]+)%\s*,\s*transparent\s*\)$/i;

const MAX_VAR_INDIRECTION_DEPTH = 10;

const themeTokenCache = new Map<A11yTheme, ReadonlyMap<string, string>>();

export function themeToken(theme: A11yTheme, name: string): string {
  const value = loadThemeTokens(theme).get(name);
  if (value === undefined) {
    throw new Error(
      `Theme token ${name} is not declared in the ${THEME_BLOCK_SELECTORS[theme]} block of globals.css`
    );
  }
  return value;
}

export function isThemeToken(name: string): boolean {
  return (
    loadThemeTokens(A11yTheme.Light).has(name) ||
    loadThemeTokens(A11yTheme.Dark).has(name)
  );
}

export function resolveThemeColor(theme: A11yTheme, value: string): string {
  return resolveThemeColorAtDepth(theme, value, 0);
}

function resolveThemeColorAtDepth(
  theme: A11yTheme,
  value: string,
  depth: number
): string {
  if (depth > MAX_VAR_INDIRECTION_DEPTH) {
    throw new Error(`Cyclic or too-deep CSS colour indirection: ${value}`);
  }

  const trimmed = value.trim();

  const varMatch = trimmed.match(VAR_REFERENCE_PATTERN);
  if (varMatch?.groups) {
    return resolveThemeColorAtDepth(
      theme,
      themeToken(theme, varMatch.groups.name),
      depth + 1
    );
  }

  const mixMatch = trimmed.match(COLOR_MIX_WITH_TRANSPARENT_PATTERN);
  if (mixMatch?.groups) {
    const base = parseCssColor(
      resolveThemeColorAtDepth(theme, mixMatch.groups.color, depth + 1)
    );
    const alpha = base.alpha * (Number(mixMatch.groups.percent) / 100);
    return `rgba(${Math.round(base.r)}, ${Math.round(base.g)}, ${Math.round(base.b)}, ${alpha})`;
  }

  if (trimmed.startsWith("var(") || trimmed.startsWith("color-mix(")) {
    throw new Error(`Unsupported CSS colour expression: ${value}`);
  }

  return trimmed;
}

function loadThemeTokens(theme: A11yTheme): ReadonlyMap<string, string> {
  const cached = themeTokenCache.get(theme);
  if (cached) {
    return cached;
  }
  const parsed = parseThemeBlock(
    readFileSync(GLOBALS_CSS_PATH, "utf8"),
    THEME_BLOCK_SELECTORS[theme]
  );
  themeTokenCache.set(theme, parsed);
  return parsed;
}

function parseThemeBlock(
  css: string,
  selector: string
): ReadonlyMap<string, string> {
  const tokens = new Map<string, string>();
  let depth = 0;
  let inBlock = false;

  for (const line of css.split("\n")) {
    if (!inBlock) {
      if (line.trim() === `${selector} {`) {
        inBlock = true;
        depth = 1;
      }
      continue;
    }

    const match = line.match(CUSTOM_PROPERTY_PATTERN);
    if (match?.groups) {
      tokens.set(match.groups.name, match.groups.value.trim());
    }

    depth += countChar(line, "{") - countChar(line, "}");
    if (depth <= 0) {
      break;
    }
  }

  if (tokens.size === 0) {
    throw new Error(
      `No custom properties parsed from the ${selector} block of ${GLOBALS_CSS_PATH}`
    );
  }
  return tokens;
}

function countChar(line: string, char: string): number {
  let total = 0;
  for (const current of line) {
    if (current === char) {
      total += 1;
    }
  }
  return total;
}
