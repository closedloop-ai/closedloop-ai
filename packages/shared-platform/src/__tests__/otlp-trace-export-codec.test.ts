import { describe, expect, it } from "vitest";
import {
  decodeOtlpTraceExportRequest,
  encodeOtlpTraceExportRequest,
} from "../otlp/trace-export-codec";

const LATE_NANOS = "18446744073709551615";

describe("OTLP trace export codec", () => {
  it("round-trips every span field, 64-bit times exactly", () => {
    const request = {
      resourceSpans: [
        {
          resource: {
            attributes: [{ key: "service.name", value: { stringValue: "a" } }],
            droppedAttributesCount: 1,
          },
          schemaUrl: "https://opentelemetry.io/schemas/1.39.0",
          scopeSpans: [
            {
              scope: {
                name: "s",
                version: "1",
                attributes: [],
                droppedAttributesCount: 2,
              },
              schemaUrl: "https://opentelemetry.io/schemas/1.39.0",
              spans: [
                {
                  traceId: Buffer.alloc(16, 1),
                  spanId: Buffer.alloc(8, 2),
                  parentSpanId: Buffer.alloc(8, 3),
                  traceState: "vendor=1",
                  flags: 257,
                  name: "chat",
                  kind: 3,
                  startTimeUnixNano: "1763000000000000001",
                  endTimeUnixNano: LATE_NANOS,
                  attributes: [
                    { key: "tokens", value: { intValue: "9007199254740993" } },
                  ],
                  droppedAttributesCount: 4,
                  events: [
                    {
                      name: "retry",
                      timeUnixNano: "1763000000000000002",
                      attributes: [{ key: "e", value: { boolValue: true } }],
                      droppedAttributesCount: 5,
                    },
                  ],
                  droppedEventsCount: 6,
                  links: [
                    {
                      traceId: Buffer.alloc(16, 4),
                      spanId: Buffer.alloc(8, 5),
                      traceState: "vendor=2",
                      attributes: [{ key: "l", value: { doubleValue: 1.5 } }],
                      droppedAttributesCount: 7,
                      flags: 1,
                    },
                  ],
                  droppedLinksCount: 8,
                  status: { code: 2, message: "failed" },
                },
              ],
            },
          ],
        },
      ],
    };

    const decoded = decodeOtlpTraceExportRequest(
      encodeOtlpTraceExportRequest(request)
    );

    expect(decoded).toEqual(request);
  });

  it("decodes an empty body as an export with no resource spans", () => {
    expect(decodeOtlpTraceExportRequest(new Uint8Array())).toEqual({
      resourceSpans: [],
    });
  });
});
