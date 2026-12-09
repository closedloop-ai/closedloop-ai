import fs from "node:fs";
import path from "node:path";
import {
  CollectingSink,
  type PackScanPlan,
  type SkillUpsertRow,
} from "../../src/main/packs/pack-scanner.js";

export function writeFixtureFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

export function skillMarkdown(fields: Record<string, string>): string {
  const lines = Object.entries(fields).map(
    ([key, value]) => `${key}: ${value}`
  );
  return `---\n${lines.join("\n")}\n---\n\nBody.\n`;
}

export function overrideEnv(
  key: string,
  value: string | undefined
): () => void {
  const hadKey = Object.hasOwn(process.env, key);
  const previous = process.env[key];
  if (value === undefined) {
    Reflect.deleteProperty(process.env, key);
  } else {
    process.env[key] = value;
  }
  return () => {
    if (hadKey && previous !== undefined) {
      process.env[key] = previous;
    } else {
      Reflect.deleteProperty(process.env, key);
    }
  };
}

export async function runWithSink<T>(
  run: (sink: CollectingSink) => Promise<T>,
  recentProjectRoots: string[] = []
): Promise<{ result: T; plan: PackScanPlan }> {
  const sink = new CollectingSink(recentProjectRoots);
  const result = await run(sink);
  return { result, plan: sink.toPlan() };
}

export function sortSkills(skills: SkillUpsertRow[]): SkillUpsertRow[] {
  return [...skills].sort(
    (a, b) => a.harness.localeCompare(b.harness) || a.name.localeCompare(b.name)
  );
}
