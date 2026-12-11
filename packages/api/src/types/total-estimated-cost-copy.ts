export const TOTAL_ESTIMATED_COST_COPY = {
  label: "Total estimated cost",
  shortLabel: "Cost",
  info: {
    what: "Estimated cost of AI usage in the selected range, every billing type included.",
    how: "Each session's token usage is priced at its model's API rates and counted once per session, whether it was billed to an API key, covered by a subscription, or of unknown billing type. Usage that could not be priced is excluded, so the figure is an estimate rather than an invoice.",
  },
} as const;

export const TOTAL_ESTIMATED_COST_LABEL = TOTAL_ESTIMATED_COST_COPY.label;

export const TOTAL_ESTIMATED_COST_ALIAS_LABEL =
  TOTAL_ESTIMATED_COST_COPY.shortLabel;
