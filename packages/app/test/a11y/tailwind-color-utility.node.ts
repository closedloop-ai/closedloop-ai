import { isThemeToken } from "./theme-tokens.node";

export const ColorProperty = {
  Background: "bg",
  Text: "text",
  Ring: "ring",
  RingOffset: "ring-offset",
} as const;
export type ColorProperty = (typeof ColorProperty)[keyof typeof ColorProperty];

export const UtilityPrefix = {
  None: "",
  Dark: "dark:",
  AlertDescription: "*:data-[slot=alert-description]:",
  FocusVisible: "focus-visible:",
  FocusWithin: "focus-within:",
  DarkFocusVisible: "dark:focus-visible:",
  AriaInvalidFocusVisible: "aria-invalid:focus-visible:",
  DarkAriaInvalidFocusVisible: "dark:aria-invalid:focus-visible:",
} as const;
export type UtilityPrefix = (typeof UtilityPrefix)[keyof typeof UtilityPrefix];

const LITERAL_COLORS: Readonly<Record<string, string>> = {
  white: "#ffffff",
  black: "#000000",
};

const UTILITY_PATTERN = /^(?<name>[a-z0-9-]+?)(?:\/(?<percent>\d{1,3}))?$/i;
const WHITESPACE_PATTERN = /\s+/;

export function utilityColor(
  className: string,
  property: ColorProperty,
  prefix: UtilityPrefix = UtilityPrefix.None
): string | undefined {
  const matches = className
    .split(WHITESPACE_PATTERN)
    .filter((token) => token.length > 0)
    .map((token) => utilityValue(token, property, prefix))
    .filter((value): value is string => value !== undefined);

  const unique = [...new Set(matches)];
  if (unique.length > 1) {
    throw new Error(
      `Ambiguous ${prefix}${property}- colour in class string: ${unique.join(", ")}`
    );
  }
  return unique[0];
}

export function requiredUtilityColor(
  className: string,
  property: ColorProperty,
  prefix: UtilityPrefix = UtilityPrefix.None
): string {
  const color = utilityColor(className, property, prefix);
  if (color === undefined) {
    throw new Error(
      `No ${prefix}${property}- colour in class string: ${className}`
    );
  }
  return color;
}

function utilityValue(
  token: string,
  property: ColorProperty,
  prefix: UtilityPrefix
): string | undefined {
  if (!token.startsWith(prefix)) {
    return undefined;
  }
  const bare = token.slice(prefix.length);
  if (!bare.startsWith(`${property}-`)) {
    return undefined;
  }

  const match = bare.slice(property.length + 1).match(UTILITY_PATTERN);
  if (!match?.groups) {
    return undefined;
  }
  return colorExpression(match.groups.name, match.groups.percent);
}

function colorExpression(
  name: string,
  percent: string | undefined
): string | undefined {
  const base = LITERAL_COLORS[name] ?? tokenReference(name);
  if (base === undefined) {
    return undefined;
  }
  if (percent === undefined) {
    return base;
  }
  return `color-mix(in oklab, ${base} ${Number(percent)}%, transparent)`;
}

function tokenReference(name: string): string | undefined {
  return isThemeToken(`--${name}`) ? `var(--${name})` : undefined;
}
