import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { SyncedAgentSession } from "../../../../main/agent-sync/agent-session-sync-contract";
import { DESKTOP_AGENT_STATUS } from "../../../../main/database/db-constants";

export const EGRESS_PROBE_SENTINELS: Record<string, readonly string[]> = {
  "Session shape, timing & cost": ["clsentinel-session-model"],
  "Tool-call activity (names & counts)": ["clsentinel-tool-name"],
  "Tool inputs & file contents": [
    "clsentinel-tool-input",
    "clsentinel-file-content",
    "clsentinel-definition-content",
  ],
  "Prompts & completions": [
    "clsentinel-user-prompt",
    "clsentinel-assistant-completion",
    "clsentinel-event-summary",
    "clsentinel-plan-prose",
    "clsentinel-delegation-prompt",
    "clsentinel-agent-task",
    "clsentinel-unenumerated-metadata",
    "clsentinel-agent-metadata",
    "clsentinel-agent-path-collision",
    "clsentinel-session-name",
  ],
};

export const UNENUMERATED_METADATA_KEY = "clsentinelUnenumeratedChannel";

export const OMITTED_METADATA_SENTINEL = "clsentinel-omitted-metadata";

export const SECRET_IN_MESSAGE_TEXT =
  "sk-ant-api03-clsentinelmessageAAAABBBBCCCCDDDDEEEEFFFFGGGGHHHH";
export const SECRET_IN_DEFINITION_CONTENT =
  "sk-ant-api03-clsentineldefinitionAAAABBBBCCCCDDDDEEEEFFFFGGGG";
export const SECRET_IN_UNENUMERATED_METADATA =
  "sk-ant-api03-clsentinelunenumeratedAAAABBBBCCCCDDDDEEEEFFFF";
export const SECRET_IN_AGENT_METADATA =
  "sk-ant-api03-clsentinelagentmetaAAAABBBBCCCCDDDDEEEEFFFFGGGG";
export const SECRET_IN_NESTED_MESSAGE_TEXT =
  "sk-ant-api03-clsentinelnestedAAAABBBBCCCCDDDDEEEEFFFFGGGGHHHH";
export const NESTED_MESSAGES_HOLDER_KEY = "clsentinelNestedMessagesHolder";

export const AGENT_METADATA_COLLIDING_STRUCTURAL_KEY = "gitBranch";

export const BENIGN_SECRET_LOOKALIKE =
  "release-sk-branch-AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHH";

export function buildEgressProbeSession(): SyncedAgentSession {
  const at = "2026-01-01T00:00:00.000Z";
  return {
    externalSessionId: "probe-session",
    name: "clsentinel-session-name",
    status: SESSION_STATUS.ACTIVE,
    startedAt: at,
    updatedAt: at,
    model: "clsentinel-session-model",
    tokenUsageByModel: [],
    metadata: {
      messages: [
        {
          role: "user",
          text: `clsentinel-user-prompt ${SECRET_IN_MESSAGE_TEXT}`,
        },
        { role: "assistant", text: "clsentinel-assistant-completion" },
      ],
      plans: [{ source: "ExitPlanMode", content: "clsentinel-plan-prose" }],
      slashCommands: [
        {
          name: "/probe",
          timestamp: at,
          definitionSnapshot: {
            kind: "command",
            rawName: "/probe",
            normalizedName: "probe",
            content: `clsentinel-definition-content ${SECRET_IN_DEFINITION_CONTENT}`,
            capturedAt: at,
          },
        },
      ],
      [UNENUMERATED_METADATA_KEY]: `clsentinel-unenumerated-metadata ${SECRET_IN_UNENUMERATED_METADATA}`,
      [NESTED_MESSAGES_HOLDER_KEY]: {
        messages: [
          {
            role: "user",
            timestamp: at,
            text: `clsentinel-nested-message ${SECRET_IN_NESTED_MESSAGE_TEXT}`,
          },
        ],
      },
      gitBranch: BENIGN_SECRET_LOOKALIKE,
      tokenSeries: [OMITTED_METADATA_SENTINEL],
    },
    agents: [
      {
        externalAgentId: "probe-agent",
        name: "clsentinel-delegation-prompt",
        type: "subagent",
        status: DESKTOP_AGENT_STATUS.WORKING,
        task: "clsentinel-agent-task",
        metadata: {
          clsentinelAgentChannel: `clsentinel-agent-metadata ${SECRET_IN_AGENT_METADATA}`,
          [AGENT_METADATA_COLLIDING_STRUCTURAL_KEY]:
            "clsentinel-agent-path-collision",
        },
      },
    ],
    events: [
      {
        externalEventId: "probe-event",
        agentExternalId: "probe-agent",
        eventType: "tool_use",
        toolName: "clsentinel-tool-name",
        createdAt: at,
        summary: "clsentinel-event-summary",
        data: {
          input: "clsentinel-tool-input",
          content: "clsentinel-file-content",
        },
      },
    ],
  };
}
