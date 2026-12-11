import compatibilityConfig from "../../vitest.config.compatibility.mts";
import integrationConfig from "../../vitest.config.integration.mts";
import unitConfig from "../../vitest.config.mts";

const CONFIGS_BY_NAME = {
  "vitest.config.mts": unitConfig,
  "vitest.config.integration.mts": integrationConfig,
  "vitest.config.compatibility.mts": compatibilityConfig,
} as Record<string, { root?: string } | undefined>;

const requested = process.argv[2];
const config = requested ? CONFIGS_BY_NAME[requested] : undefined;
if (!config) {
  process.stderr.write(
    `unknown config ${JSON.stringify(requested)} — expected one of ${Object.keys(CONFIGS_BY_NAME).join(", ")}\n`
  );
  process.exit(2);
}

process.stdout.write(String(config.root ?? "<no root>"));
