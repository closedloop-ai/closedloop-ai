import { categoryMixForToolUses } from "../src/main/collectors/evidence/build-session-evidence.js";
import {
  TOOL_CATEGORY_VALUES,
  ToolCategory,
} from "../src/main/collectors/evidence/evidence-model.js";
import {
  createNormalizedSession,
  type Harness,
  type NormalizedSession,
  type NormalizedToolUse,
} from "../src/main/collectors/types.js";

export const TS = "2026-06-07T00:00:00.000Z";

export function tool(
  name: string,
  extra?: Partial<NormalizedToolUse>
): NormalizedToolUse {
  return { name, timestamp: TS, ...extra };
}

export function sessionWith(
  overrides?: Partial<NormalizedSession>
): NormalizedSession {
  return createNormalizedSession({ sessionId: "s", ...overrides });
}

export function categoryOf(
  harness: Harness,
  t: NormalizedToolUse
): ToolCategory | null {
  const mix = categoryMixForToolUses([t], harness);
  const hit = TOOL_CATEGORY_VALUES.filter(
    (c) =>
      c !== ToolCategory.HumanTurn &&
      c !== ToolCategory.DeclaredIntent &&
      c !== ToolCategory.DeclaredPlan &&
      c !== ToolCategory.DeclaredUtility &&
      mix[c] > 0
  );
  return hit.length === 1 ? hit[0] : null;
}
