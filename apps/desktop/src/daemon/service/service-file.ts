import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export function writeFileIfChanged(target: string, contents: string): boolean {
  if (readIfPresent(target) === contents) {
    return false;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, contents, { mode: 0o644 });
    fs.renameSync(temporary, target);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
  return true;
}

function readIfPresent(target: string): string | null {
  try {
    return fs.readFileSync(target, "utf8");
  } catch {
    return null;
  }
}
