import { extractExpectedIndexNames } from "./database-integrity/store-integrity-probe.js";
import { MIGRATIONS } from "./migration/migrations-manifest.js";

export function closedloopExpectedIndexNames(
  migrations: readonly { readonly sql: string }[] = MIGRATIONS
): readonly string[] {
  return extractExpectedIndexNames(migrations);
}
