import { cpSync, existsSync, rmSync } from "node:fs";
import path from "node:path";

const appRoot = path.resolve(import.meta.dirname, "..");
const source = path.resolve(appRoot, "../storybook/storybook-static");
const target = path.join(appRoot, "public/storybook");
const rerun =
  "Run `pnpm turbo run build --filter=prototypes` from the repo root.";

if (!process.env.TURBO_HASH) {
  fail(
    `This build copies ${source}, which only a turbo run guarantees is this commit's Storybook build. ${rerun}`
  );
}
if (!existsSync(path.join(source, "index.html"))) {
  fail(
    `${source} holds no Storybook build: \`storybook#build\` must run first. ${rerun}`
  );
}
rmSync(target, { recursive: true, force: true });
cpSync(source, target, { recursive: true });

function fail(message) {
  console.error(message);
  process.exit(1);
}
