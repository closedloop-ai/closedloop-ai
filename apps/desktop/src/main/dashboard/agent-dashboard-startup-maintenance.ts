import { homedir } from "node:os";
import path from "node:path";
import type {
  AgentDashboardLog,
  InvokeStoreOp,
} from "./agent-dashboard-runtime-options.js";

export async function scanAgentDashboardPacks(
  invokeStoreOp: InvokeStoreOp,
  log: AgentDashboardLog
): Promise<void> {
  try {
    await invokeStoreOp("packScanner.run");
    log("agent-dashboard", "Pack scanner completed");
  } catch (e) {
    log(
      "agent-dashboard",
      `Pack scanner failed: ${e instanceof Error ? e.message : String(e)}`
    );
  }
}

export async function backfillClaudePlans(
  invokeStoreOp: InvokeStoreOp,
  log: AgentDashboardLog
): Promise<void> {
  try {
    const plansDir = path.join(
      process.env.CLAUDE_HOME || path.join(homedir(), ".claude"),
      "plans"
    );
    const count = (await invokeStoreOp("plans.backfill", [plansDir])) as number;
    if (count > 0) {
      log("agent-dashboard", `Backfilled ${count} plans from ~/.claude/plans/`);
    }
  } catch (e) {
    log(
      "agent-dashboard",
      `Plan backfill failed: ${e instanceof Error ? e.message : String(e)}`
    );
  }
}
