import "../utility-process/install-node-parent-port.js";
import { discoverDefinitions } from "./definition-discovery.js";
import {
  createPackScanComputedResponse,
  createPackScanDefinitionsOmittedResponse,
  createPackScanDefinitionsResponse,
  createPackScanFailedResponse,
  definitionBudgetOmissionReason,
  type PackScanWorkerRequest,
  PackScanWorkerRequestType,
  type PackScanWorkerResponse,
  packScanWorkerRequestSchema,
  requestIdFromWorkerMessage,
  toDefinitionWire,
} from "./pack-scan-worker-protocol.js";
import { computePackScan } from "./pack-scanner.js";

process.parentPort.on("message", (messageEvent) => {
  handleWorkerMessage(messageEvent.data).catch((error: unknown) => {
    const requestId = requestIdFromWorkerMessage(messageEvent.data);
    if (!requestId) {
      return;
    }
    try {
      process.parentPort.postMessage(
        createPackScanFailedResponse(requestId, workerErrorMessage(error))
      );
    } catch {}
  });
});

async function handleWorkerMessage(message: unknown): Promise<void> {
  const parsedRequest = packScanWorkerRequestSchema.safeParse(message);
  if (!parsedRequest.success) {
    const requestId = requestIdFromWorkerMessage(message);
    if (requestId) {
      process.parentPort.postMessage(
        createPackScanFailedResponse(requestId, "invalid pack scan request")
      );
    }
    return;
  }
  const request = parsedRequest.data;
  try {
    process.parentPort.postMessage(await computeResponse(request));
  } catch (error) {
    process.parentPort.postMessage(
      createPackScanFailedResponse(request.requestId, workerErrorMessage(error))
    );
  }
}

async function computeResponse(
  request: PackScanWorkerRequest
): Promise<PackScanWorkerResponse> {
  if (request.type === PackScanWorkerRequestType.Definitions) {
    const definitions = toDefinitionWire(
      discoverDefinitions(request.scanRoots)
    );
    const omissionReason = definitionBudgetOmissionReason(definitions);
    if (omissionReason) {
      return createPackScanDefinitionsOmittedResponse(
        request.requestId,
        omissionReason
      );
    }
    return createPackScanDefinitionsResponse(request.requestId, definitions);
  }
  const result = await computePackScan({
    recentProjectRoots: request.recentProjectRoots,
  });
  return createPackScanComputedResponse(request.requestId, result);
}

function workerErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
