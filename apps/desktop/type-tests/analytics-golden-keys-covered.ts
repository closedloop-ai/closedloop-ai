import type { TokenAnalytics } from "../src/shared/agent-db-contract.js";
import { TOKEN_ANALYTICS_BY_MODEL_KEYS } from "../test/fixtures/analytics-golden.js";

export const tokenAnalyticsByModelKeysCovered: Record<
  keyof TokenAnalytics["byModel"][number],
  true
> = TOKEN_ANALYTICS_BY_MODEL_KEYS;
