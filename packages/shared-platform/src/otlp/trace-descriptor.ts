import type protobuf from "protobufjs";

export const otlpTraceNamespace: protobuf.INamespace = {
  nested: {
    v1: {
      nested: {
        Span: {
          fields: {
            traceId: { type: "bytes", id: 1 },
            spanId: { type: "bytes", id: 2 },
            traceState: { type: "string", id: 3 },
            parentSpanId: { type: "bytes", id: 4 },
            flags: { type: "fixed32", id: 16 },
            name: { type: "string", id: 5 },
            kind: { type: "int32", id: 6 },
            startTimeUnixNano: { type: "fixed64", id: 7 },
            endTimeUnixNano: { type: "fixed64", id: 8 },
            attributes: {
              rule: "repeated",
              type: "opentelemetry.proto.common.v1.KeyValue",
              id: 9,
            },
            droppedAttributesCount: { type: "uint32", id: 10 },
            events: {
              rule: "repeated",
              type: "opentelemetry.proto.trace.v1.Span.Event",
              id: 11,
            },
            droppedEventsCount: { type: "uint32", id: 12 },
            links: {
              rule: "repeated",
              type: "opentelemetry.proto.trace.v1.Span.Link",
              id: 13,
            },
            droppedLinksCount: { type: "uint32", id: 14 },
            status: {
              type: "opentelemetry.proto.trace.v1.Status",
              id: 15,
            },
          },
          nested: {
            Event: {
              fields: {
                timeUnixNano: { type: "fixed64", id: 1 },
                name: { type: "string", id: 2 },
                attributes: {
                  rule: "repeated",
                  type: "opentelemetry.proto.common.v1.KeyValue",
                  id: 3,
                },
                droppedAttributesCount: { type: "uint32", id: 4 },
              },
            },
            Link: {
              fields: {
                traceId: { type: "bytes", id: 1 },
                spanId: { type: "bytes", id: 2 },
                traceState: { type: "string", id: 3 },
                attributes: {
                  rule: "repeated",
                  type: "opentelemetry.proto.common.v1.KeyValue",
                  id: 4,
                },
                droppedAttributesCount: { type: "uint32", id: 5 },
                flags: { type: "fixed32", id: 6 },
              },
            },
          },
        },
        Status: {
          fields: {
            message: { type: "string", id: 2 },
            code: { type: "int32", id: 3 },
          },
        },
        ScopeSpans: {
          fields: {
            scope: {
              type: "opentelemetry.proto.common.v1.InstrumentationScope",
              id: 1,
            },
            spans: {
              rule: "repeated",
              type: "opentelemetry.proto.trace.v1.Span",
              id: 2,
            },
            schemaUrl: { type: "string", id: 3 },
          },
        },
        ResourceSpans: {
          fields: {
            resource: {
              type: "opentelemetry.proto.resource.v1.Resource",
              id: 1,
            },
            scopeSpans: {
              rule: "repeated",
              type: "opentelemetry.proto.trace.v1.ScopeSpans",
              id: 2,
            },
            schemaUrl: { type: "string", id: 3 },
          },
        },
      },
    },
  },
};
