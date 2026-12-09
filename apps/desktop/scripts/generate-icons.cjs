#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const {
  extractTrayPaths,
  makeSquareTray,
} = require("./generate-icons-lib.cjs");

let sharp;
try {
  sharp = require("sharp");
} catch {
  try {
    sharp = require("/tmp/icon-gen/node_modules/sharp");
  } catch {
    console.error(
      "sharp not found. Install it first:\n  cd /tmp && mkdir -p icon-gen && cd icon-gen && npm init -y && npm install sharp"
    );
    process.exit(1);
  }
}

const desktopDir = path.resolve(__dirname, "..");
const appIconSvg = fs.readFileSync(path.join(desktopDir, "app-icon.svg"));
const traySvg = fs.readFileSync(
  path.join(desktopDir, "resources/trayIconTemplate.svg"),
  "utf8"
);

const trayPaths = extractTrayPaths(traySvg);

async function main() {
  const resDir = path.join(desktopDir, "resources");

  await sharp(appIconSvg)
    .resize(1024, 1024)
    .png()
    .toFile(path.join(resDir, "icon-1024.png"));
  console.log("  icon-1024.png");

  await sharp(Buffer.from(makeSquareTray(72, trayPaths)))
    .resize(18, 18)
    .png()
    .toFile(path.join(resDir, "trayIconTemplate.png"));
  console.log("  trayIconTemplate.png (18x18)");

  await sharp(Buffer.from(makeSquareTray(144, trayPaths)))
    .resize(36, 36)
    .png()
    .toFile(path.join(resDir, "trayIconTemplate@2x.png"));
  console.log("  trayIconTemplate@2x.png (36x36)");

  const iconsetDir = path.join(resDir, "icon.iconset");
  fs.mkdirSync(iconsetDir, { recursive: true });

  for (const s of [16, 32, 128, 256, 512]) {
    await sharp(appIconSvg)
      .resize(s, s)
      .png()
      .toFile(path.join(iconsetDir, `icon_${s}x${s}.png`));
    await sharp(appIconSvg)
      .resize(s * 2, s * 2)
      .png()
      .toFile(path.join(iconsetDir, `icon_${s}x${s}@2x.png`));
  }
  console.log("  icon.iconset/ (run iconutil to convert to .icns)");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
