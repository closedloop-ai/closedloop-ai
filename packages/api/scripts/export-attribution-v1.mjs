import { createHash } from "node:crypto";
import {
  dailyResultFixture,
  pageResultFixture,
  pricedResultFixture,
  undatedResultFixture,
} from "../dist/types/attribution-v1/fixtures.js";
import { ordinarySyncFixtures } from "../dist/types/attribution-v1/legacy-fixtures.js";
import {
  attributionV1Manifest,
  generateAttributionV1JsonSchemas,
} from "../dist/types/attribution-v1/manifest.js";
import {
  diagnosticsFixtures,
  launchFixtures,
  readCompatibilityFixtures,
} from "../dist/types/attribution-v1/read-fixtures.js";
import { historyFixtures } from "../dist/types/attribution-v1/recovery-fixtures.js";
import { roundingFixtures } from "../dist/types/attribution-v1/rounding-fixtures.js";
import { extentFixture } from "../dist/types/attribution-v1/source-extent-fixtures.js";

const sha256 = async (data) => createHash("sha256").update(data).digest();
const artifact = {
  manifest: attributionV1Manifest,
  schemas: generateAttributionV1JsonSchemas(),
  fixtures: {
    dailyResultFixture,
    pricedResultFixture,
    undatedResultFixture,
    pages: await pageResultFixture(pricedResultFixture, 3, sha256),
    ordinarySyncFixtures,
    readCompatibilityFixtures,
    diagnosticsFixtures,
    launchFixtures,
    historyFixtures,
    roundingFixtures,
    extentFixture,
  },
};
process.stdout.write(`${JSON.stringify(artifact, null, 2)}\n`);
