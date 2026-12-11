import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type UpdateTelemetryState,
  UpdateTelemetryStateSchema,
} from "./update-attempt-record.js";

export const UPDATE_TELEMETRY_STATE_FILENAME = "update-telemetry-state.json";

export type UpdateTelemetryStore = {
  read: () => UpdateTelemetryState;
  write: (state: UpdateTelemetryState) => void;
  clear: () => void;
};

export function createUpdateTelemetryStore(
  directory: string
): UpdateTelemetryStore {
  const filePath = join(directory, UPDATE_TELEMETRY_STATE_FILENAME);
  return {
    read() {
      let raw: string;
      try {
        raw = readFileSync(filePath, "utf8");
      } catch {
        return {};
      }
      try {
        return UpdateTelemetryStateSchema.parse(JSON.parse(raw));
      } catch {
        return {};
      }
    },
    write(state) {
      try {
        mkdirSync(dirname(filePath), { recursive: true });
        writeFileSync(filePath, `${JSON.stringify(state)}\n`, "utf8");
      } catch {}
    },
    clear() {
      try {
        rmSync(filePath, { force: true });
      } catch {}
    },
  };
}
