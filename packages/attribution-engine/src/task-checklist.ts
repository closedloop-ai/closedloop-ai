import { items, object, str } from "./transcript-fields.ts";

export function localChecklist(
  tool: string,
  args: Record<string, unknown>
): boolean | undefined {
  if (tool !== "update_plan") {
    return;
  }
  const statuses = items(args.plan).map((step) => str(object(step).status));
  if (
    statuses.length &&
    statuses.every((value) => value && knownStatus.has(value))
  ) {
    return statuses.some((value) => value !== "completed");
  }
}

const knownStatus = new Set(["pending", "in_progress", "completed"]);
