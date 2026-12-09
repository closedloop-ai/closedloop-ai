import { z } from "zod";
import { isPlainRecord } from "./plain-record";

function describeReceived(input: unknown): string {
  return Object.prototype.toString.call(input).slice(8, -1);
}

export function protoSafeRecord<
  Key extends z.ZodType<string, string>,
  Value extends z.ZodTypeAny,
>(keySchema: Key, valueSchema: Value) {
  return z
    .custom<Record<string, unknown>>(isPlainRecord, {
      error: (issue) =>
        `Expected a plain object, received ${describeReceived(issue.input)}`,
    })
    .transform((input, ctx): Record<string, z.output<Value>> => {
      const built: Record<string, z.output<Value>> = Object.create(null);
      for (const name of Object.getOwnPropertyNames(input)) {
        const own = Object.getOwnPropertyDescriptor(input, name);
        if (own === undefined || !own.enumerable) {
          continue;
        }
        const key = keySchema.safeParse(name);
        if (!key.success) {
          for (const issue of key.error.issues) {
            ctx.addIssue({ ...issue, path: [name, ...issue.path] });
          }
          continue;
        }
        const value = valueSchema.safeParse(own.value);
        if (!value.success) {
          for (const issue of value.error.issues) {
            ctx.addIssue({ ...issue, path: [name, ...issue.path] });
          }
          continue;
        }
        built[key.data] = value.data;
      }
      return { ...built };
    });
}
