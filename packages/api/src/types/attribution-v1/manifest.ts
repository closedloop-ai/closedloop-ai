import { z } from "zod";
import { attributionPageEnvelopeV1 } from "./envelope.ts";
import {
  attributionDiagnosticsReadV1,
  confirmedLaunchReadV1,
} from "./links-diagnostics.ts";
import { attributionShareReadV1, attributionShareResponseV1 } from "./read.ts";
import {
  historyAdmissionRequestV1,
  historyAdmissionV1,
  historyBudgetV1,
  historyDownloadV1,
  historyInventoryRequestV1,
  historyInventoryV1,
  historyLeaseRequestV1,
  historyLeaseV1,
} from "./recovery.ts";
import { attributionResultV1 } from "./result.ts";
import {
  attributionNegotiationV1,
  attributionPageV1,
  attributionReplyV1,
  attributionSyncEndpoint,
} from "./transport.ts";

export const AttributionConsumer = {
  Engine: "engine",
  Desktop: "desktop",
  Api: "api",
  CostScreens: "costScreens",
} as const;

const schemas = {
  attributionResultV1,
  attributionPageV1,
  attributionPageEnvelopeV1,
  attributionNegotiationV1,
  attributionReplyV1,
  attributionShareReadV1,
  attributionShareResponseV1,
  confirmedLaunchReadV1,
  attributionDiagnosticsReadV1,
  historyInventoryRequestV1,
  historyInventoryV1,
  historyLeaseRequestV1,
  historyLeaseV1,
  historyAdmissionRequestV1,
  historyAdmissionV1,
  historyDownloadV1,
  historyBudgetV1,
};
type SchemaName = keyof typeof schemas;

export const attributionV1Manifest = {
  version: 1,
  endpoint: attributionSyncEndpoint,
  families: [
    {
      schemas: ["attributionResultV1", "attributionPageV1"],
      obligations: ["C03", "C07", "C15", "R16", "R39-wire"],
      consumers: [
        AttributionConsumer.Engine,
        AttributionConsumer.Desktop,
        AttributionConsumer.Api,
      ],
      fixtures: [
        "dailyResultFixture",
        "pricedResultFixture",
        "undatedResultFixture",
      ],
    },
    {
      schemas: [
        "attributionPageEnvelopeV1",
        "attributionNegotiationV1",
        "attributionReplyV1",
      ],
      obligations: ["C01", "C02", "C04", "C05", "C13", "C17"],
      consumers: [AttributionConsumer.Desktop, AttributionConsumer.Api],
      fixtures: ["pageResultFixture", "AttributionFixtureService"],
    },
    {
      schemas: [
        "attributionShareReadV1",
        "attributionShareResponseV1",
        "confirmedLaunchReadV1",
        "attributionDiagnosticsReadV1",
      ],
      obligations: ["C08", "C09", "C16", "R26-read", "BP63"],
      consumers: [
        AttributionConsumer.Api,
        AttributionConsumer.CostScreens,
        AttributionConsumer.Desktop,
      ],
      fixtures: ["localReadFixture", "readCompatibilityFixtures"],
    },
    {
      schemas: [
        "historyInventoryRequestV1",
        "historyInventoryV1",
        "historyLeaseRequestV1",
        "historyLeaseV1",
        "historyAdmissionRequestV1",
        "historyAdmissionV1",
        "historyDownloadV1",
        "historyBudgetV1",
      ],
      obligations: ["C10", "R35-wire"],
      consumers: [AttributionConsumer.Api, AttributionConsumer.Desktop],
      fixtures: ["historyFixtures"],
    },
  ],
} as const satisfies {
  version: number;
  endpoint: typeof attributionSyncEndpoint;
  families: ReadonlyArray<{
    schemas: readonly SchemaName[];
    obligations: readonly string[];
    consumers: readonly (typeof AttributionConsumer)[keyof typeof AttributionConsumer][];
    fixtures: readonly string[];
  }>;
};

export function generateAttributionV1JsonSchemas() {
  return Object.fromEntries(
    Object.entries(schemas).map(([name, schema]) => [
      name,
      z.toJSONSchema(schema, { target: "draft-2020-12", io: "input" }),
    ])
  );
}
