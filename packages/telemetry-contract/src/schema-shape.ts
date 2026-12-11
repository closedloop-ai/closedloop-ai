import type { AppTelemetry } from "../app";
import type { IpcTelemetry } from "../ipc";
import type { PermissionTelemetry } from "../permission";
import type { SyncTelemetry } from "../sync";
import { TelemetryAttribute } from "./attributes";
import type { GenAiTelemetry } from "./gen-ai";
import type { ResourceTelemetry } from "./resource";
import type {
  TelemetrySchemaName,
  TelemetrySchemaName as TelemetrySchemaNameValue,
} from "./schema-name";
import type { SpanEnvelope, SpanTelemetry } from "./span";

export type SchemaShape<K extends TelemetrySchemaName> =
  K extends typeof TelemetrySchemaNameValue.App
    ? AppTelemetry
    : K extends typeof TelemetrySchemaNameValue.Resource
      ? ResourceTelemetry
      : K extends typeof TelemetrySchemaNameValue.Span
        ? SpanTelemetry
        : K extends typeof TelemetrySchemaNameValue.GenAi
          ? GenAiTelemetry
          : K extends typeof TelemetrySchemaNameValue.Sync
            ? SyncTelemetry
            : K extends typeof TelemetrySchemaNameValue.Permission
              ? PermissionTelemetry
              : K extends typeof TelemetrySchemaNameValue.Ipc
                ? IpcTelemetry
                : never;

export type ExactSchemaAttributes<
  K extends TelemetrySchemaName,
  A extends SchemaShape<K>,
> = A & Record<Exclude<keyof A, keyof SchemaShape<K>>, never>;

type TelemetryEmitPayload<
  K extends TelemetrySchemaName,
  A extends SchemaShape<K>,
> = {
  name: string;
  attributes: ExactSchemaAttributes<K, A>;
};

export type TelemetryEmitFunction = <
  K extends TelemetrySchemaName,
  const A extends SchemaShape<K>,
>(
  schemaName: K,
  payload: TelemetryEmitPayload<K, A>
) => void;

type SpanEnvelopeFields<DurationMs extends number> = Omit<
  SpanEnvelope,
  "attributes" | "duration_ms" | "schema_name"
> & {
  duration_ms: DurationMs;
};

type SpanDurationAttribute<
  K extends TelemetrySchemaName,
  DurationMs extends number,
> = K extends typeof TelemetrySchemaNameValue.Span
  ? { [TelemetryAttribute.DurationMs]: DurationMs }
  : Record<never, never>;

export type TelemetrySpanEnvelopePayload<
  K extends TelemetrySchemaName,
  A extends SchemaShape<K>,
  DurationMs extends number = number,
> = SpanEnvelopeFields<DurationMs> & {
  schema_name: K;
  attributes: ExactSchemaAttributes<K, A> &
    SpanDurationAttribute<K, DurationMs>;
};

export type TelemetrySpanEmitFunction = <
  K extends TelemetrySchemaName,
  const A extends SchemaShape<K>,
  const DurationMs extends number,
>(
  payload: TelemetrySpanEnvelopePayload<K, A, DurationMs>
) => void;
