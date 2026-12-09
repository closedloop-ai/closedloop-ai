import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { isRecord } from "../scripts/collector-codegen-common";
import { CollectorTailSamplingPath } from "../scripts/generate-collector-tail-sampling";

export type VerificationEndpoints = {
  readonly otlpHttpPort: number;
  readonly metricsPort: number;
  readonly exportFilePath: string;
};

export const DEFAULT_VERIFICATION_ENDPOINTS: VerificationEndpoints = {
  otlpHttpPort: 4318,
  metricsPort: 8888,
  exportFilePath: "/output/traces.json",
};

export const VERIFICATION_EXPORT_FLUSH_INTERVAL_MS = 100;

function readCommittedFragment(): string {
  const fragmentUrl = new URL(
    `../${CollectorTailSamplingPath.Fragment}`,
    import.meta.url
  );
  return readFileSync(fileURLToPath(fragmentUrl), "utf-8");
}

export function parseTailSamplingProcessor(
  fragmentSource: string
): Record<string, unknown> {
  const parsed: unknown = YAML.parse(fragmentSource);
  const block = isRecord(parsed) ? parsed.tail_sampling : undefined;
  if (!isRecord(block)) {
    throw new Error(
      'Committed tail-sampling fragment does not contain a "tail_sampling" block.'
    );
  }
  return block;
}

export function renderVerificationCollectorConfig(
  fragmentSource: string,
  endpoints: VerificationEndpoints = DEFAULT_VERIFICATION_ENDPOINTS
): string {
  const tailSampling = parseTailSamplingProcessor(fragmentSource);

  const config = {
    receivers: {
      otlp: {
        protocols: {
          http: { endpoint: `0.0.0.0:${endpoints.otlpHttpPort}` },
        },
      },
    },
    processors: {
      tail_sampling: tailSampling,
    },
    exporters: {
      file: {
        path: endpoints.exportFilePath,
        flush_interval: `${VERIFICATION_EXPORT_FLUSH_INTERVAL_MS}ms`,
      },
    },
    service: {
      telemetry: {
        metrics: {
          readers: [
            {
              pull: {
                exporter: {
                  prometheus: {
                    host: "0.0.0.0",
                    port: endpoints.metricsPort,
                  },
                },
              },
            },
          ],
        },
      },
      pipelines: {
        traces: {
          receivers: ["otlp"],
          processors: ["tail_sampling"],
          exporters: ["file"],
        },
      },
    },
  };

  return YAML.stringify(config, { indent: 2 });
}

export function buildVerificationCollectorConfig(
  endpoints: VerificationEndpoints = DEFAULT_VERIFICATION_ENDPOINTS
): string {
  return renderVerificationCollectorConfig(readCommittedFragment(), endpoints);
}
