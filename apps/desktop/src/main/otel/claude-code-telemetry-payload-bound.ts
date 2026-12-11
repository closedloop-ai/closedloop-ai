import type {
  DesktopClaudeCodeComponentTelemetryInput,
  DesktopClaudeCodeDropCounterInput,
  DesktopClaudeCodeSessionTelemetryInput,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import {
  DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
  DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_REQUEST_MAX_BYTES,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";

export function boundClaudeCodeTelemetryPayload(input: {
  session: DesktopClaudeCodeSessionTelemetryInput;
  dropCounters: readonly DesktopClaudeCodeDropCounterInput[];
}): DesktopClaudeCodeSessionTelemetryInput {
  const { session, dropCounters } = input;
  if (fitsRequestCap(session, dropCounters)) {
    return session;
  }
  const all = session.components ?? [];
  let low = 0;
  let high = all.length;
  while (low < high) {
    const mid = Math.floor((low + high + 1) / 2);
    if (fitsRequestCap(shedTo(session, all, mid), dropCounters)) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return shedTo(session, all, low);
}

function fitsRequestCap(
  session: DesktopClaudeCodeSessionTelemetryInput,
  dropCounters: readonly DesktopClaudeCodeDropCounterInput[]
): boolean {
  const body = JSON.stringify({
    protocolVersion: DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
    session,
    dropCounters,
  });
  return (
    Buffer.byteLength(body, "utf8") <=
    DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_REQUEST_MAX_BYTES
  );
}

function shedTo(
  session: DesktopClaudeCodeSessionTelemetryInput,
  all: readonly DesktopClaudeCodeComponentTelemetryInput[],
  keep: number
): DesktopClaudeCodeSessionTelemetryInput {
  return {
    ...session,
    components: all.slice(0, keep),
    componentsTruncated: true,
  };
}
