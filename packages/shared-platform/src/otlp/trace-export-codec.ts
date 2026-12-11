import { getOtlpRequestType, OtlpExportKind } from "./proto-descriptor";

export function decodeOtlpTraceExportRequest(
  body: Uint8Array
): Record<string, unknown> {
  const type = getOtlpRequestType(OtlpExportKind.Traces);
  return type.toObject(type.decode(body), { longs: String, arrays: true });
}

export function encodeOtlpTraceExportRequest(
  request: Record<string, unknown>
): Uint8Array {
  const type = getOtlpRequestType(OtlpExportKind.Traces);
  return type.encode(type.fromObject(request)).finish();
}
