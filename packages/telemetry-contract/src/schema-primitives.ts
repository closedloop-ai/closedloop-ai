import { z } from "zod";

export const TelemetryTextMaxLength = {
  ServiceName: 128,
  ServiceVersion: 128,
  AppInstallationId: 128,
  AppClientVersion: 64,
  DeviceId: 128,
  AppOrganizationId: 64,
  DeploymentEnvironmentName: 128,
  ExceptionType: 128,
  ExceptionMessage: 2048,
  ExceptionStacktrace: 16_384,
  UrlPath: 2048,
  CodeFunctionName: 256,
  CodeFilePath: 1024,
  ErrorType: 256,
  ArtifactType: 64,
  ArtifactStatus: 64,
  GenAiRequestModel: 256,
  GenAiResponseId: 256,
  UpdateVersion: 128,
} as const;

export const TelemetryDurationMsMax = 86_400_000;

export const TELEMETRY_UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;

export const hasNoControlCharacters = (value: string) =>
  Array.from(value).every((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint > 0x1f && codePoint !== 0x7f;
  });

export const hasMaxCodePointLength = (value: string, maxLength: number) =>
  Array.from(value).length <= maxLength;

export const boundedText = (maxLength: number) =>
  z
    .string()
    .min(1)
    .refine(
      (value) => hasMaxCodePointLength(value, maxLength),
      `must contain at most ${maxLength} Unicode code points`
    )
    .refine(hasNoControlCharacters, "must not contain control characters");
