import { z } from "zod";

const toastOptionsSchema = z.object({
  action: z.object({
    label: z.string(),
    onClick: z.custom<() => void>((value) => typeof value === "function"),
  }),
});

export function lastToastAction(spy: { mock: { calls: unknown[][] } }): {
  label: string;
  onClick: () => void;
} {
  const parsed = toastOptionsSchema.safeParse(spy.mock.calls.at(-1)?.[1]);
  if (!parsed.success) {
    throw new Error("Expected a toast with an action");
  }
  return parsed.data.action;
}
