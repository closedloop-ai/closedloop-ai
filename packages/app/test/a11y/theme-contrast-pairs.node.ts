import { alertVariants } from "@repo/design-system/components/ui/alert";
import type { BadgeProps } from "@repo/design-system/components/ui/badge";
import { badgeVariants } from "@repo/design-system/components/ui/badge";
import { buttonVariants } from "@repo/design-system/components/ui/button";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { INLINE_EDIT_FEEDBACK_CLASS } from "@repo/design-system/components/ui/inline-edit-feedback";
import { INVALID_STATE_UTILITIES } from "@repo/design-system/components/ui/invalid-state";
import { cn } from "@repo/design-system/lib/utils";
import { FOCUS_WITHIN_RING_CLASS } from "../../shared/lib/focus-within-ring";
import {
  A11yTheme,
  ContrastThreshold,
  contrastRatio,
  parseCssColor,
  resolveCompositedBackground,
} from "./contrast";
import {
  ColorProperty,
  requiredUtilityColor,
  UtilityPrefix,
  utilityColor,
} from "./tailwind-color-utility.node";
import { resolveThemeColor } from "./theme-tokens.node";

export const WcagCriterion = {
  TextMinimum: "1.4.3",
  NonText: "1.4.11",
} as const;
export type WcagCriterion = (typeof WcagCriterion)[keyof typeof WcagCriterion];

export const Enforcement = {
  Required: "required",
  Informational: "informational",
} as const;
export type Enforcement = (typeof Enforcement)[keyof typeof Enforcement];

export type ContrastPair = {
  id: string;
  criterion: WcagCriterion;
  enforcement: Enforcement;
  surface: readonly string[];
  surfaceByTheme?: Partial<Record<A11yTheme, readonly string[]>>;
  foreground: string;
  foregroundByTheme?: Partial<Record<A11yTheme, string>>;
  source: string;
};

export type Measurement = {
  id: string;
  criterion: WcagCriterion;
  enforcement: Enforcement;
  ratio: number;
  minimumRatio: number;
  passes: boolean;
};

const CRITERION_MINIMUM_RATIO: Record<WcagCriterion, number> = {
  [WcagCriterion.TextMinimum]: ContrastThreshold.NormalText,
  [WcagCriterion.NonText]: ContrastThreshold.NonText,
};

export function measurePair(pair: ContrastPair, theme: A11yTheme): Measurement {
  const layers = (pair.surfaceByTheme?.[theme] ?? pair.surface).map((layer) =>
    resolveThemeColor(theme, layer)
  );
  const background = parseCssColor(
    resolveCompositedBackground([...layers].reverse())
  );
  const foreground = parseCssColor(
    resolveThemeColor(theme, pair.foregroundByTheme?.[theme] ?? pair.foreground)
  );
  const ratio = contrastRatio(foreground, background);
  const minimumRatio = CRITERION_MINIMUM_RATIO[pair.criterion];
  return {
    id: pair.id,
    criterion: pair.criterion,
    enforcement: pair.enforcement,
    ratio,
    minimumRatio,
    passes: ratio >= minimumRatio,
  };
}

export function measureTheme(
  theme: A11yTheme,
  pairs: readonly ContrastPair[]
): readonly Measurement[] {
  return pairs.map((pair) => measurePair(pair, theme));
}

const BADGE = "design-system/components/ui/badge.tsx → badgeVariants";
const ALERT = "design-system/components/ui/alert.tsx → alertVariants";
const DOT =
  "design-system/components/ui/primitives/status-badge.tsx → ToneBadge";
const AGENTS_DOT = "app/agents/lib/component-meta.tsx → STATUS_DOT_TONE";
const BUTTON = "design-system/components/ui/button.tsx → buttonVariants";
const CHIP_RING =
  "design-system/components/ui/chip.tsx → CHIP_FOCUS_RING_CLASS";
const FOCUS_WITHIN_RING = "app/shared/lib/focus-within-ring.ts";
const INVALID_STATE = "design-system/components/ui/invalid-state.ts";
const INLINE_EDIT_FEEDBACK =
  "design-system/components/ui/inline-edit-feedback.tsx → INLINE_EDIT_FEEDBACK_CLASS";
const GLOBALS = "design-system/styles/globals.css";
const COMMENTS = "collaboration/client/comments.css";

const CARD: readonly string[] = ["var(--card)"];
const BACKGROUND: readonly string[] = ["var(--background)"];
const POPOVER: readonly string[] = ["var(--popover)"];

const FOCUS_RING_SURFACES = [
  { on: "background", page: BACKGROUND },
  { on: "card", page: CARD },
  { on: "popover", page: POPOVER },
] as const;

function tint(token: string, percent: number): string {
  return `color-mix(in oklab, var(${token}) ${percent}%, transparent)`;
}

function text(
  id: string,
  foreground: string,
  surface: readonly string[],
  source: string
): ContrastPair {
  return {
    id,
    criterion: WcagCriterion.TextMinimum,
    enforcement: Enforcement.Required,
    surface,
    foreground,
    source,
  };
}

function graphic(
  id: string,
  foreground: string,
  surface: readonly string[],
  source: string,
  enforcement: Enforcement = Enforcement.Required
): ContrastPair {
  return {
    id,
    criterion: WcagCriterion.NonText,
    enforcement,
    surface,
    foreground,
    source,
  };
}

function dotInPill(id: string, variant: BadgeVariant): ContrastPair {
  return graphic(
    id,
    badgeText(variant),
    badgePill(variant),
    DOT,
    Enforcement.Informational
  );
}

function badgeTextPair(variant: BadgeVariant): ContrastPair {
  return text(
    `badge ${variant} text`,
    badgeText(variant),
    badgePill(variant),
    BADGE
  );
}

function alertPairs(variant: AlertVariant): readonly ContrastPair[] {
  const surface = alertSurface(variant);
  return [
    text(`alert ${variant} title`, alertTitleText(variant), surface, ALERT),
    text(
      `alert ${variant} description`,
      alertDescriptionText(variant),
      surface,
      ALERT
    ),
  ];
}

type BadgeVariant = NonNullable<BadgeProps["variant"]>;
type ButtonVariant = NonNullable<
  NonNullable<Parameters<typeof buttonVariants>[0]>["variant"]
>;

const BUTTON_VARIANT_COVERAGE: Record<ButtonVariant, true> = {
  default: true,
  destructive: true,
  outline: true,
  secondary: true,
  ghost: true,
  link: true,
  linkForeground: true,
};

const BADGE_VARIANT_COVERAGE: Record<BadgeVariant, true> = {
  default: true,
  secondary: true,
  destructive: true,
  error: true,
  success: true,
  warning: true,
  info: true,
  accent: true,
  ai: true,
  muted: true,
  neutral: true,
  outline: true,
};
type AlertVariant = NonNullable<
  NonNullable<Parameters<typeof alertVariants>[0]>["variant"]
>;

function badgePill(variant: BadgeVariant): readonly string[] {
  const fill = utilityColor(
    badgeVariants({ variant }),
    ColorProperty.Background
  );
  return fill === undefined ? CARD : ["var(--card)", fill];
}

function badgeText(variant: BadgeVariant): string {
  return requiredUtilityColor(badgeVariants({ variant }), ColorProperty.Text);
}

function alertSurface(variant: AlertVariant): readonly string[] {
  const fill = utilityColor(
    alertVariants({ variant }),
    ColorProperty.Background
  );
  return fill === undefined ? CARD : ["var(--card)", fill];
}

function alertTitleText(variant: AlertVariant): string {
  return requiredUtilityColor(alertVariants({ variant }), ColorProperty.Text);
}

function alertDescriptionText(variant: AlertVariant): string {
  return requiredUtilityColor(
    alertVariants({ variant }),
    ColorProperty.Text,
    UtilityPrefix.AlertDescription
  );
}

export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  text("foreground on background", "var(--foreground)", BACKGROUND, GLOBALS),
  text("card-foreground on card", "var(--card-foreground)", CARD, GLOBALS),
  text(
    "popover-foreground on popover",
    "var(--popover-foreground)",
    ["var(--popover)"],
    GLOBALS
  ),
  text(
    "muted-foreground on background",
    "var(--muted-foreground)",
    BACKGROUND,
    GLOBALS
  ),
  text("muted-foreground on card", "var(--muted-foreground)", CARD, GLOBALS),
  text("link on background", "var(--link)", BACKGROUND, GLOBALS),
  text(
    "inline edit feedback on background",
    requiredUtilityColor(INLINE_EDIT_FEEDBACK_CLASS, ColorProperty.Text),
    BACKGROUND,
    INLINE_EDIT_FEEDBACK
  ),
  text("link on card", "var(--link)", CARD, GLOBALS),
  text(
    "comment highlight text",
    "var(--foreground)",
    ["var(--background)", "var(--highlight)"],
    COMMENTS
  ),
  text(
    "chart axis label on background",
    "var(--chart-axis-label)",
    BACKGROUND,
    GLOBALS
  ),
  text(
    "sidebar-foreground on sidebar",
    "var(--sidebar-foreground)",
    ["var(--sidebar)"],
    GLOBALS
  ),
  text(
    "sidebar-accent-foreground on sidebar-accent",
    "var(--sidebar-accent-foreground)",
    ["var(--sidebar)", "var(--sidebar-accent)"],
    GLOBALS
  ),
  text(
    "sidebar-primary-foreground on sidebar-primary",
    "var(--sidebar-primary-foreground)",
    ["var(--sidebar)", "var(--sidebar-primary)"],
    GLOBALS
  ),
  text(
    "progress badge text",
    "var(--progress-badge-text)",
    ["var(--card)", "var(--progress-badge-bg)"],
    GLOBALS
  ),
  badgeTextPair("default"),
  badgeTextPair("secondary"),
  {
    ...badgeTextPair("destructive"),
    surfaceByTheme: {
      [A11yTheme.Dark]: [
        "var(--card)",
        requiredUtilityColor(
          badgeVariants({ variant: "destructive" }),
          ColorProperty.Background,
          UtilityPrefix.Dark
        ),
      ],
    },
  },
  badgeTextPair("error"),
  badgeTextPair("success"),
  badgeTextPair("warning"),
  badgeTextPair("info"),
  badgeTextPair("accent"),
  badgeTextPair("ai"),
  badgeTextPair("muted"),
  badgeTextPair("neutral"),
  badgeTextPair("outline"),
  ...alertPairs("destructive"),
  ...alertPairs("error"),
  ...alertPairs("warning"),
  ...alertPairs("info"),
  ...alertPairs("success"),
  dotInPill("success dot in pill", "success"),
  dotInPill("danger dot in pill", "error"),
  dotInPill("warning dot in pill", "warning"),
  dotInPill("info dot in pill", "info"),
  dotInPill("accent dot in pill", "accent"),
  dotInPill("muted dot in pill", "muted"),
  dotInPill("default dot in neutral pill", "neutral"),
  graphic(
    "agents active dot on background",
    "var(--primary)",
    BACKGROUND,
    AGENTS_DOT
  ),
  graphic(
    "agents new dot on background",
    "var(--success)",
    BACKGROUND,
    AGENTS_DOT
  ),
  graphic(
    "agents active dot at pulse trough on background",
    tint("--primary", 45),
    BACKGROUND,
    AGENTS_DOT
  ),
  graphic(
    "agents active dot at pulse trough on card",
    tint("--primary", 45),
    CARD,
    AGENTS_DOT
  ),
  graphic(
    "agents new dot at pulse trough on background",
    tint("--success", 45),
    BACKGROUND,
    AGENTS_DOT
  ),
  graphic(
    "agents new dot at pulse trough on card",
    tint("--success", 45),
    CARD,
    AGENTS_DOT
  ),
  graphic(
    "input border on background",
    "var(--input-border)",
    BACKGROUND,
    GLOBALS
  ),
  graphic("input border on card", "var(--input-border)", CARD, GLOBALS),
  graphic(
    "focus ring as authored on background",
    "var(--ring)",
    BACKGROUND,
    DOT
  ),
  graphic("focus ring as authored on card", "var(--ring)", CARD, DOT),
  graphic(
    "default outline-ring on background",
    "var(--ring)",
    BACKGROUND,
    GLOBALS
  ),
  graphic("default outline-ring on card", "var(--ring)", CARD, GLOBALS),
  ...(Object.keys(BUTTON_VARIANT_COVERAGE) as ButtonVariant[]).flatMap(
    (variant) =>
      focusRingPairs(
        `button ${variant}`,
        cn(buttonVariants({ variant })),
        BUTTON
      )
  ),
  ...(Object.keys(BADGE_VARIANT_COVERAGE) as BadgeVariant[]).flatMap(
    (variant) =>
      focusRingPairs(`badge ${variant}`, cn(badgeVariants({ variant })), BADGE)
  ),
  ...invalidFocusRingPairs(),
  ...focusRingPairs("chip recipe", CHIP_FOCUS_RING_CLASS, CHIP_RING),
  ...FOCUS_RING_SURFACES.map(({ on, page }) =>
    graphic(
      `focus-within frame focus ring on ${on}`,
      requiredUtilityColor(
        FOCUS_WITHIN_RING_CLASS,
        ColorProperty.Ring,
        UtilityPrefix.FocusWithin
      ),
      page,
      FOCUS_WITHIN_RING
    )
  ),
];

function focusRingPairs(
  id: string,
  className: string,
  source: string
): readonly ContrastPair[] {
  const ring = requiredUtilityColor(
    className,
    ColorProperty.Ring,
    UtilityPrefix.FocusVisible
  );
  const darkRing = utilityColor(
    className,
    ColorProperty.Ring,
    UtilityPrefix.DarkFocusVisible
  );
  const foregroundByTheme =
    darkRing === undefined ? {} : { [A11yTheme.Dark]: darkRing };
  return FOCUS_RING_SURFACES.map(({ on, page }) => ({
    ...graphic(
      `${id} focus ring on ${on}`,
      ring,
      ringSurface(page, className, UtilityPrefix.None),
      source
    ),
    surfaceByTheme: {
      [A11yTheme.Dark]: ringSurface(page, className, UtilityPrefix.Dark),
    },
    foregroundByTheme,
  }));
}

function ringSurface(
  page: readonly string[],
  className: string,
  fillPrefix: UtilityPrefix
): readonly string[] {
  const offset = utilityColor(
    className,
    ColorProperty.RingOffset,
    UtilityPrefix.FocusVisible
  );
  if (offset !== undefined) {
    return [...page, offset];
  }
  const fill =
    utilityColor(className, ColorProperty.Background, fillPrefix) ??
    utilityColor(className, ColorProperty.Background);
  return fill === undefined ? page : [...page, fill];
}

function invalidFocusRingPairs(): readonly ContrastPair[] {
  const ring = requiredUtilityColor(
    INVALID_STATE_UTILITIES,
    ColorProperty.Ring,
    UtilityPrefix.AriaInvalidFocusVisible
  );
  const darkRing = requiredUtilityColor(
    INVALID_STATE_UTILITIES,
    ColorProperty.Ring,
    UtilityPrefix.DarkAriaInvalidFocusVisible
  );
  const foregroundByTheme = { [A11yTheme.Dark]: darkRing };
  return [
    {
      ...graphic(
        "invalid focus ring on background",
        ring,
        BACKGROUND,
        INVALID_STATE
      ),
      foregroundByTheme,
    },
    {
      ...graphic("invalid focus ring on card", ring, CARD, INVALID_STATE),
      foregroundByTheme,
    },
  ];
}
