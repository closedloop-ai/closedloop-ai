import fs from "node:fs";
import path from "node:path";
import {
  FIXTURE_SOURCE_DIR,
  qualificationDirs,
  RECEIPT_FILE,
  stagingPaths,
} from "./qualification-env";

function targets(root: string): Record<string, string> {
  const paths = stagingPaths(root);
  return {
    renderer: paths.renderer,
    assets: path.join(paths.fixture, "assets"),
    "dist-main": paths.distMain,
    tools: paths.tools,
  };
}

export function stageFixture(
  root: string,
  source: string = FIXTURE_SOURCE_DIR
): void {
  fs.rmSync(root, { recursive: true, force: true });
  const paths = stagingPaths(root);
  const sub = targets(root);
  fs.mkdirSync(paths.fixture, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = entry.isDirectory()
      ? sub[entry.name]
      : path.join(paths.fixture, entry.name);
    if (to === undefined) {
      throw new Error(`fixture directory ${entry.name} has no staging target`);
    }
    fs.cpSync(from, to, { recursive: true });
  }
  fs.writeFileSync(
    path.join(paths.dist, "package.json"),
    `${JSON.stringify({ type: "commonjs" })}\n`
  );
}

export default function globalSetup(): void {
  const { dir, root } = qualificationDirs();
  fs.mkdirSync(dir, { recursive: true });
  fs.rmSync(path.join(dir, RECEIPT_FILE), { force: true });
  stageFixture(root);
}
