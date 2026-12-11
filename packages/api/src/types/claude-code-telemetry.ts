export const ClaudeCodeTelemetryAvailability = {
  Recorded: "recorded",
  AbsentByHarness: "absent_by_harness",
  NotRecorded: "not_recorded",
} as const;
export type ClaudeCodeTelemetryAvailability =
  (typeof ClaudeCodeTelemetryAvailability)[keyof typeof ClaudeCodeTelemetryAvailability];

export const ClaudeCodeCostSource = {
  HarnessCostEvent: "claude_code_cost_event",
  ProducerApiRequestMicros: "claude_code_api_request_cost_usd_micros",
  DesktopEstimate: "session_estimated_cost",
  HarnessResultEnvelope: "session_authoritative_cost_usd",
} as const;
export type ClaudeCodeCostSource =
  (typeof ClaudeCodeCostSource)[keyof typeof ClaudeCodeCostSource];

export const ClaudeCodeCostUnit = {
  Usd: "usd",
  UsdMicros: "usd_micros",
} as const;
export type ClaudeCodeCostUnit =
  (typeof ClaudeCodeCostUnit)[keyof typeof ClaudeCodeCostUnit];

export type ClaudeCodeCostReading = {
  source: ClaudeCodeCostSource;
  unit: ClaudeCodeCostUnit;
  value: string;
};

export type ClaudeCodeSignalReading = {
  recorded: boolean;
  count: number | null;
};

export type ClaudeCodeSignalReadings = {
  costEvents: ClaudeCodeSignalReading;
  apiRequests: ClaudeCodeSignalReading;
  errorEvents: ClaudeCodeSignalReading;
  permissionEvents: ClaudeCodeSignalReading;
  permissionModeChanges: ClaudeCodeSignalReading;
  mcpServerConnections: ClaudeCodeSignalReading;
  toolResults: ClaudeCodeSignalReading;
  llmRequests: ClaudeCodeSignalReading;
  authEvents: ClaudeCodeSignalReading;
  pluginEvents: ClaudeCodeSignalReading;
  sessionStarts: ClaudeCodeSignalReading;
};

export type ClaudeCodeActiveTimeReading = {
  activityType: string;
  seconds: string;
};

export type ClaudeCodeLinesOfCodeReading = {
  model: string;
  changeType: string;
  lineCount: string;
};

export type ClaudeCodeIdentityReading = {
  organizationId: string | null;
  identitySource: string | null;
  terminalType: string | null;
  appVersion: string | null;
  appEntrypoint: string | null;
};

export type ClaudeCodeComponentReading = {
  attributionKey: string;
  attributionSource: string;
  agentName: string | null;
  skillName: string | null;
  pluginName: string | null;
  mcpServerName: string | null;
  mcpToolName: string | null;
  querySource: string | null;
  speed: string | null;
  effort: string | null;
  costEventCount: number;
  cost: ClaudeCodeCostReading | null;
};

export type ClaudeCodeDropCounterReading = {
  harness: string;
  reason: string;
  droppedCount: string;
  firstObservedAt: string;
  lastObservedAt: string;
};

export type ClaudeCodeCompletenessReading = {
  complete: boolean;
  drops: readonly ClaudeCodeDropCounterReading[];
  componentsPartial: boolean;
  activeTimePartial: boolean;
  linesOfCodePartial: boolean;
};

export type ClaudeCodeTelemetryResponse = {
  availability: ClaudeCodeTelemetryAvailability;
  harness: string;
  protocolVersion: number | null;
  observedFrom: string | null;
  observedTo: string | null;
  signals: ClaudeCodeSignalReadings;
  costs: readonly ClaudeCodeCostReading[];
  components: readonly ClaudeCodeComponentReading[];
  activeTime: readonly ClaudeCodeActiveTimeReading[] | null;
  linesOfCode: readonly ClaudeCodeLinesOfCodeReading[] | null;
  identity: ClaudeCodeIdentityReading | null;
  completeness: ClaudeCodeCompletenessReading;
};

export function unrecordedSignal(): ClaudeCodeSignalReading {
  return { recorded: false, count: null };
}

export function signalReadingOf(
  count: number | null | undefined
): ClaudeCodeSignalReading {
  if (count === null || count === undefined) {
    return unrecordedSignal();
  }
  return { recorded: true, count };
}
