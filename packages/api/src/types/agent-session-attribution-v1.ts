import { ATTRIBUTION_PROTOCOL_VERSION } from "./attribution-v1/constants.ts";
import {
  attributionPageEnvelopeV1,
  decodeAttributionPage,
  verifyCompleteStage,
} from "./attribution-v1/envelope.ts";
import {
  attributionDiagnosticsReadV1,
  confirmedLaunchReadV1,
} from "./attribution-v1/links-diagnostics.ts";
import {
  decodeLosslessResult,
  digestResult,
  projectLosslessRows,
} from "./attribution-v1/lossless-result.ts";
import {
  attributionV1Manifest,
  generateAttributionV1JsonSchemas,
} from "./attribution-v1/manifest.ts";
import { attributionProducerResultV1 as producerResultSchema } from "./attribution-v1/producer-result.ts";
import {
  attributionShareReadV1,
  attributionShareResponseV1,
} from "./attribution-v1/read.ts";
import {
  historyAdmissionRequestV1,
  historyAdmissionV1,
  historyBudgetV1,
  historyDownloadV1,
  historyInventoryRequestV1,
  historyInventoryV1,
  historyLeaseRequestV1,
  historyLeaseV1,
} from "./attribution-v1/recovery.ts";
import {
  attributionNegotiationV1,
  attributionPageV1,
  attributionReplyV1,
  attributionSyncEndpoint,
} from "./attribution-v1/transport.ts";

export const attributionProducerResultV1 = producerResultSchema;

export const attributionV1 = {
  protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
  producer: {
    result: attributionProducerResultV1,
    page: attributionPageV1,
  },
  resultReader: {
    decode: decodeLosslessResult,
    digest: digestResult,
    projectRows: projectLosslessRows,
  },
  sync: {
    endpoint: attributionSyncEndpoint,
    negotiation: attributionNegotiationV1,
    envelope: attributionPageEnvelopeV1,
    reply: attributionReplyV1,
    decodePage: decodeAttributionPage,
    verifyCompleteStage,
  },
  reads: {
    shareRequest: attributionShareReadV1,
    shareResponse: attributionShareResponseV1,
    launch: confirmedLaunchReadV1,
    diagnostics: attributionDiagnosticsReadV1,
  },
  history: {
    inventoryRequest: historyInventoryRequestV1,
    inventory: historyInventoryV1,
    leaseRequest: historyLeaseRequestV1,
    lease: historyLeaseV1,
    admissionRequest: historyAdmissionRequestV1,
    admission: historyAdmissionV1,
    download: historyDownloadV1,
    budget: historyBudgetV1,
  },
  manifest: attributionV1Manifest,
  generateJsonSchemas: generateAttributionV1JsonSchemas,
} as const;
