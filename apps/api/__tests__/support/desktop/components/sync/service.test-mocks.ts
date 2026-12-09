import { type Mock, vi } from "vitest";

export const mocks: {
  withDb: Mock & { tx: Mock };
  findOwnedDeviceById: Mock;
  upsert: Mock;
  versionUpsert: Mock;
  versionUpdate: Mock;
  versionCreateMany: Mock;
  versionUpdateMany: Mock;
  versionFindMany: Mock;
  executeRaw: Mock;
  registerDefinitionVersion: Mock;
  ensureDefinitionVersions: Mock;
  relinkActiveForComputeTarget: Mock;
  componentFindMany: Mock;
  componentFindUnique: Mock;
  componentFindFirst: Mock;
  usageFindFirst: Mock;
  invocationFindFirst: Mock;
  definitionVersionFindMany: Mock;
  logInfo: Mock;
  logWarn: Mock;
  indexManyAfterCommit: Mock;
  removeManyAfterCommit: Mock;
  emitTelemetryMetric: Mock;
} = {
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  findOwnedDeviceById: vi.fn(),
  upsert: vi.fn(),
  versionUpsert: vi.fn(),
  versionUpdate: vi.fn(),
  versionCreateMany: vi.fn(),
  versionUpdateMany: vi.fn(),
  versionFindMany: vi.fn(),
  executeRaw: vi.fn(),
  registerDefinitionVersion: vi.fn(),
  ensureDefinitionVersions: vi.fn((_tx: unknown, inputs: readonly unknown[]) =>
    Promise.resolve(inputs.map((_input, index) => `variant-version-${index}`))
  ),
  relinkActiveForComputeTarget: vi.fn(),
  componentFindMany: vi.fn(),
  componentFindUnique: vi.fn(),
  componentFindFirst: vi.fn(),
  usageFindFirst: vi.fn(),
  invocationFindFirst: vi.fn(),
  definitionVersionFindMany: vi.fn(),
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  indexManyAfterCommit: vi.fn(),
  removeManyAfterCommit: vi.fn(),
  emitTelemetryMetric: vi.fn(),
};

export function databaseModuleMock(): {
  withDb: Mock & { tx: Mock };
  SourceAccessState: { accessible: string; inaccessible: string };
} {
  return {
    withDb: mocks.withDb,
    SourceAccessState: {
      accessible: "accessible",
      inaccessible: "inaccessible",
    },
  };
}

export function computeTargetsModuleMock() {
  return {
    computeTargetsService: { findOwnedDeviceById: mocks.findOwnedDeviceById },
  };
}

export function logModuleMock() {
  return { log: { info: mocks.logInfo, warn: mocks.logWarn } };
}

export function telemetryModuleMock() {
  return { emitTelemetryMetric: mocks.emitTelemetryMetric };
}

export function componentInvocationsModuleMock() {
  return {
    agentComponentInvocationsService: {
      relinkActiveForComputeTarget: mocks.relinkActiveForComputeTarget,
    },
  };
}

export function definitionRegistryModuleMock() {
  return {
    registerDefinitionVersion: mocks.registerDefinitionVersion,
    ensureDefinitionVersions: mocks.ensureDefinitionVersions,
  };
}

export function searchIndexModuleMock<T extends object>(actual: T) {
  return {
    ...actual,
    searchIndexService: {
      indexManyAfterCommit: mocks.indexManyAfterCommit,
      removeManyAfterCommit: mocks.removeManyAfterCommit,
    },
  };
}
