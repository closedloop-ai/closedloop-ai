import {
  DesktopOtelSignal,
  type RendererOtelBridgeRecord,
  type RendererOtelExceptionBridgeRecord,
  type RendererOtelGenericBridgeRecord,
} from "../src/shared/renderer-otel-bridge-constants.js";

export function isExceptionBridgeRecord(
  record: RendererOtelBridgeRecord
): record is RendererOtelExceptionBridgeRecord {
  return (
    (record.signal === DesktopOtelSignal.Log ||
      record.signal === DesktopOtelSignal.Trace) &&
    record.name === "exception"
  );
}

export function expectExceptionRecord(
  records: RendererOtelBridgeRecord[],
  index: number
): RendererOtelExceptionBridgeRecord {
  const record = records[index];
  if (!(record && isExceptionBridgeRecord(record))) {
    throw new Error(`expected an exception bridge record at index ${index}`);
  }
  return record;
}

export function expectGenericRecord(
  records: RendererOtelBridgeRecord[],
  index: number
): RendererOtelGenericBridgeRecord {
  const record = records[index];
  if (!record || isExceptionBridgeRecord(record)) {
    throw new Error(`expected a generic bridge record at index ${index}`);
  }
  return record;
}
