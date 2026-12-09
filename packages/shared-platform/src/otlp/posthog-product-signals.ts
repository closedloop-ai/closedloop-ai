import {
  CollectorAllowedAttributeKeys,
  CollectorProductSignalAttributeKeys,
  TelemetryAttribute,
} from "@closedloop-ai/telemetry-contract/attributes";
import { asOtlpRecord, asOtlpRecordArray } from "./decode-utilities";
import {
  decodeOtlpTraceExportRequest,
  encodeOtlpTraceExportRequest,
} from "./trace-export-codec";

const POSTHOG_WITHHELD_ATTRIBUTE_KEYS: ReadonlySet<string> = new Set([
  TelemetryAttribute.UserId,
  TelemetryAttribute.AppClientVersion,
  TelemetryAttribute.IpcQueryRefusal,
  TelemetryAttribute.IpcMatchedCount,
  TelemetryAttribute.IpcQueryExecution,
  TelemetryAttribute.IpcQuerySource,
  TelemetryAttribute.IpcScannedCount,
]);

export const POSTHOG_ALLOWED_ATTRIBUTE_KEYS: ReadonlySet<string> = new Set(
  CollectorAllowedAttributeKeys.filter(
    (key) => !POSTHOG_WITHHELD_ATTRIBUTE_KEYS.has(key)
  )
);

export const POSTHOG_DISTINCT_ID_ATTRIBUTE = "posthog.distinct_id";

const PRODUCT_SIGNAL_ATTRIBUTE_KEYS: ReadonlySet<string> = new Set(
  CollectorProductSignalAttributeKeys
);

export function buildPosthogProductSignalsExport(
  body: Uint8Array,
  options: { deploymentEnvironmentName: string }
): Uint8Array | null {
  const request = decodeOtlpTraceExportRequest(body);
  const resourceSpans = asOtlpRecordArray(request.resourceSpans).flatMap(
    (container) =>
      productSignalResourceSpans(container, options.deploymentEnvironmentName)
  );
  return resourceSpans.length === 0
    ? null
    : encodeOtlpTraceExportRequest({ resourceSpans });
}

function productSignalResourceSpans(
  container: Record<string, unknown>,
  deploymentEnvironmentName: string
): Record<string, unknown>[] {
  const scopeSpans = asOtlpRecordArray(container.scopeSpans).flatMap(
    productSignalScopeSpans
  );
  if (scopeSpans.length === 0) {
    return [];
  }
  const resource = asOtlpRecord(container.resource);
  const attributes = redactAttributes(
    upsertAttribute(
      asOtlpRecordArray(resource.attributes),
      TelemetryAttribute.DeploymentEnvironmentName,
      { stringValue: deploymentEnvironmentName }
    )
  );
  return [
    {
      ...container,
      resource: { ...resource, attributes: withPosthogIdentity(attributes) },
      scopeSpans,
    },
  ];
}

function productSignalScopeSpans(
  scopeSpans: Record<string, unknown>
): Record<string, unknown>[] {
  const spans = asOtlpRecordArray(scopeSpans.spans)
    .filter(isProductSignal)
    .map((span) => ({
      ...span,
      attributes: redactAttributes(asOtlpRecordArray(span.attributes)),
      events: asOtlpRecordArray(span.events).map(withRedactedAttributes),
      links: asOtlpRecordArray(span.links).map(withRedactedAttributes),
    }));
  if (spans.length === 0) {
    return [];
  }
  return [
    {
      ...scopeSpans,
      ...(scopeSpans.scope === undefined
        ? {}
        : { scope: withRedactedAttributes(asOtlpRecord(scopeSpans.scope)) }),
      spans,
    },
  ];
}

function isProductSignal(span: Record<string, unknown>): boolean {
  return asOtlpRecordArray(span.attributes).some(
    (attribute) =>
      PRODUCT_SIGNAL_ATTRIBUTE_KEYS.has(String(attribute.key)) &&
      hasValue(attribute)
  );
}

function redactAttributes(
  attributes: Record<string, unknown>[]
): Record<string, unknown>[] {
  return attributes.filter((attribute) =>
    POSTHOG_ALLOWED_ATTRIBUTE_KEYS.has(String(attribute.key))
  );
}

function withPosthogIdentity(
  attributes: Record<string, unknown>[]
): Record<string, unknown>[] {
  const installationId = attributes.find(
    (attribute) =>
      attribute.key === TelemetryAttribute.AppInstallationId &&
      hasValue(attribute)
  );
  return installationId === undefined
    ? attributes
    : upsertAttribute(
        attributes,
        POSTHOG_DISTINCT_ID_ATTRIBUTE,
        asOtlpRecord(installationId.value)
      );
}

function hasValue(attribute: Record<string, unknown>): boolean {
  return Object.keys(asOtlpRecord(attribute.value)).length > 0;
}

function upsertAttribute(
  attributes: Record<string, unknown>[],
  key: string,
  value: Record<string, unknown>
): Record<string, unknown>[] {
  const replaced = attributes.map((attribute) =>
    attribute.key === key ? { key, value } : attribute
  );
  return attributes.some((attribute) => attribute.key === key)
    ? replaced
    : [...replaced, { key, value }];
}

export const POSTHOG_AI_OTLP_TRACES_URL =
  "https://us.i.posthog.com/i/v0/ai/otel";

function withRedactedAttributes(
  record: Record<string, unknown>
): Record<string, unknown> {
  return {
    ...record,
    attributes: redactAttributes(asOtlpRecordArray(record.attributes)),
  };
}
