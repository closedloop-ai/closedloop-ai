import type { ToolCats, ToolItem } from "./agent-session-tool-call.ts";
import type { TranscriptTurnIdentity } from "./transcript-turn-identity.ts";

export type TurnActor = {
  name: string | null;
  sessionId: string;
  human: string | null;
  color: string;
  harness?: string | null;
};

export type SubagentBodyLine = {
  kind: "task" | "tool" | "event" | "status";
  text: string;
  t?: string;
  err?: boolean;
};

export type TurnItem =
  | {
      type: "sessionstart";
      t: string;
      actor: TurnActor & {
        machine?: string;
        isNew?: boolean;
        isResumed?: boolean;
        ci?: boolean;
      };
    }
  | {
      type: "prompt";
      _row: number;
      t: string;
      tMs: number;
      cum: number;
      costDelta?: number;
      actor: TurnActor;
      text: string;
      transcriptIdentity?: TranscriptTurnIdentity;
    }
  | {
      type: "say";
      _row: number;
      t: string;
      tMs: number;
      cum: number;
      costDelta?: number;
      actor: TurnActor;
      text: string;
      model?: string | null;
      isThinking?: boolean;
      turnStart?: boolean;
      transcriptIdentity?: TranscriptTurnIdentity;
    }
  | {
      type: "tools";
      _row: number;
      t: string;
      tMs: number;
      endMs: number;
      cum: number;
      costDelta?: number;
      actor: TurnActor;
      summary: string;
      items: ToolItem[];
      hasFail: boolean;
      failN: number;
      defaultOpen?: boolean;
      cats: ToolCats;
      turnStart?: boolean;
      transcriptIdentity?: TranscriptTurnIdentity;
    }
  | {
      type: "subagent";
      _row: number;
      t: string;
      tMs: number;
      cum: number;
      costDelta?: number;
      actor: TurnActor;
      sub: string;
      subagentType: string | null;
      status: string;
      model: string | null;
      duration: string | null;
      tokens: string | null;
      cost: string | null;
      body: SubagentBodyLine[];
      transcriptIdentity?: TranscriptTurnIdentity;
    }
  | {
      type: "event";
      _row: number;
      t: string;
      tMs: number;
      dot: "g" | "b" | "r";
      text: string;
      tag?: string;
      transcriptIdentity?: TranscriptTurnIdentity;
    }
  | {
      type: "idle";
      gap: number;
    }
  | { type: "end"; text: string };
