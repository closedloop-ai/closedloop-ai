import { withoutTracerPreload } from "./tracer-preload-tokens.mjs";

const remaining = withoutTracerPreload(process.env).NODE_OPTIONS;
if (remaining === undefined) {
  Reflect.deleteProperty(process.env, "NODE_OPTIONS");
} else {
  process.env.NODE_OPTIONS = remaining;
}
