export const ModelPricingCurrency = {
  Usd: "USD",
} as const;
export type ModelPricingCurrency =
  (typeof ModelPricingCurrency)[keyof typeof ModelPricingCurrency];

export const ModelPricingSource = {
  PricingTableV1: "pricing_table_v1",
  GenaiPricesV1: "genai_prices_v1",
  FallbackTierV1: "fallback_tier_v1",
} as const;
export type ModelPricingSource =
  (typeof ModelPricingSource)[keyof typeof ModelPricingSource];

export const MODEL_PRICING_SOURCE_WEAKEST_FIRST = [
  ModelPricingSource.FallbackTierV1,
  ModelPricingSource.GenaiPricesV1,
  ModelPricingSource.PricingTableV1,
] as const;
