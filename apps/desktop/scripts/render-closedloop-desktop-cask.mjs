// @ts-check
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderClosedloopDesktopCask } from "./render-closedloop-formula-lib.mjs";

const [version, sha256, output] = process.argv.slice(2);
if (!(version && sha256 && output)) {
  throw new Error(
    "Usage: render-closedloop-desktop-cask.mjs <version> <sha256> <output>"
  );
}
const template = readFileSync(
  fileURLToPath(
    new URL(
      "../packaging/homebrew/closedloop-desktop.rb.template",
      import.meta.url
    )
  ),
  "utf8"
);
writeFileSync(
  output,
  renderClosedloopDesktopCask(template, { version, sha256 })
);
