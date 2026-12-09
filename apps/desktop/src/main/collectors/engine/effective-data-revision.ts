import { effectiveParsePolicy } from "../../parse-policy/effective-parse-policy.js";
import { dataRevisionFor } from "./data-revision.js";

export function effectiveDataRevision(): number {
  return dataRevisionFor(effectiveParsePolicy());
}
