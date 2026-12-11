import { SessionMeshAvoidanceAction } from "@repo/api/src/types/session-mesh-avoidance";
import { SessionMeshCommandOperation } from "@repo/api/src/types/session-mesh-local";

export const avoidanceCommandCases: [
  string[],
  string,
  Record<string, unknown>,
][] = [
  [
    [
      "avoidance-stop",
      "m-1",
      "--work-scope",
      "feature/shared",
      "--completing-agent",
      "codex:b",
      "--evidence",
      "Stopped actual duplicate work",
    ],
    SessionMeshCommandOperation.Avoidance,
    {
      action: SessionMeshAvoidanceAction.Stop,
      messageId: "m-1",
      workScope: "feature/shared",
      completingAgentId: "codex:b",
      evidence: "Stopped actual duplicate work",
    },
  ],
  [
    [
      "avoidance-complete",
      "incident-1",
      "--outcome",
      "m-2",
      "--evidence",
      "Delivered shared work",
    ],
    SessionMeshCommandOperation.Avoidance,
    {
      action: SessionMeshAvoidanceAction.Complete,
      incidentId: "incident-1",
      outcomeMessageId: "m-2",
      evidence: "Delivered shared work",
    },
  ],
];
