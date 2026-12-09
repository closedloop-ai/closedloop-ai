
export const CARD_DENSITY_ATTRIBUTE = "data-density";

export const CardDensity = {
  Comfortable: "comfortable",
  Compact: "compact",
} as const;

export type CardDensity = (typeof CardDensity)[keyof typeof CardDensity];

export const CARD_COMFORTABLE_SLOT_UTILITIES = {
  cardGap: "gap-6",
  cardPaddingY: "py-6",
  headerPaddingX: "px-6",
  contentPaddingX: "px-6",
  footerPaddingX: "px-6",
} as const;

export const CARD_COMPACT_SLOT_UTILITIES = {
  cardGap: "gap-3",
  cardPaddingY: "py-4",
  headerPaddingX: "px-4",
  contentPaddingX: "px-4",
  footerPaddingX: "px-4",
  contentMinHeight: "min-h-10",
  borderedSeamPadding: "4",
} as const;

export const CARD_DENSITY_VARIANT_CLASS =
  "[&[data-density=compact]_[data-slot=card]]:gap-3 [&[data-density=compact]_[data-slot=card]]:py-4 [&[data-density=compact]_[data-slot=card-header]]:px-4 [&[data-density=compact]_[data-slot=card-content]]:px-4 [&[data-density=compact]_[data-slot=card-content]]:min-h-10 [&[data-density=compact]_[data-slot=card-footer]]:px-4 [&[data-density=compact]_.border-b[data-slot=card-header]]:pb-4 [&[data-density=compact]_.border-t[data-slot=card-footer]]:pt-4";
