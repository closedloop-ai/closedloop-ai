#!/usr/bin/env node

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function readConfig() {
  const configPath = process.env.CLOSEDLOOP_STATUSLINE_CONFIG;
  if (!configPath) {
    return { snapshotPath: null, wrappedCommand: null };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
    if (parsed && typeof parsed === "object") {
      return {
        snapshotPath:
          typeof parsed.snapshotPath === "string" ? parsed.snapshotPath : null,
        wrappedCommand:
          typeof parsed.wrappedCommand === "string"
            ? parsed.wrappedCommand
            : null,
      };
    }
  } catch {}
  return { snapshotPath: null, wrappedCommand: null };
}

function toResetsAt(value) {
  if (typeof value === "string") {
    return value.length > 0 ? value : null;
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    try {
      return new Date(value * 1000).toISOString();
    } catch {
      return null;
    }
  }
  return null;
}

function toRateLimit(value) {
  if (!value || typeof value !== "object") {
    return null;
  }
  const used =
    typeof value.used_percentage === "number" ? value.used_percentage : null;
  if (used === null) {
    return null;
  }
  return {
    utilization: used,
    resetsAt: toResetsAt(value.resets_at),
  };
}

function buildSnapshot(json, fetchedAt) {
  const data = json && typeof json === "object" ? json : {};
  const rateLimits =
    data.rate_limits && typeof data.rate_limits === "object"
      ? data.rate_limits
      : {};
  const cost = data.cost && typeof data.cost === "object" ? data.cost : {};
  return {
    fiveHour: toRateLimit(rateLimits.five_hour),
    sevenDay: toRateLimit(rateLimits.seven_day),
    totalCostUsd:
      typeof cost.total_cost_usd === "number" ? cost.total_cost_usd : null,
    fetchedAt,
  };
}

function writeSnapshot(snapshotPath, snapshot) {
  if (!snapshotPath) {
    return;
  }
  try {
    const dir = path.dirname(snapshotPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${snapshotPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(snapshot)}\n`, "utf8");
    fs.renameSync(tmp, snapshotPath);
  } catch {}
}

function minimalRender(snapshot) {
  const segments = [];
  if (snapshot.fiveHour) {
    segments.push(`5h ${Math.round(snapshot.fiveHour.utilization)}%`);
  }
  if (snapshot.sevenDay) {
    segments.push(`7d ${Math.round(snapshot.sevenDay.utilization)}%`);
  }
  if (snapshot.totalCostUsd !== null) {
    segments.push(`$${snapshot.totalCostUsd.toFixed(2)}`);
  }
  return segments.join(" · ");
}

function renderWrapped(wrappedCommand, stdin) {
  if (!wrappedCommand) {
    return null;
  }
  try {
    return execFileSync(wrappedCommand, {
      shell: true,
      input: stdin,
      encoding: "utf8",
      timeout: 4000,
      maxBuffer: 1024 * 1024,
    });
  } catch (error) {
    const out = error && typeof error === "object" ? error.stdout : null;
    return typeof out === "string" && out.length > 0 ? out : null;
  }
}

function main(stdin, done) {
  const config = readConfig();

  let parsed;
  try {
    parsed = JSON.parse(stdin);
  } catch {
    parsed = null;
  }

  const snapshot = buildSnapshot(parsed, new Date().toISOString());
  writeSnapshot(config.snapshotPath, snapshot);

  const wrapped = renderWrapped(config.wrappedCommand, stdin);
  const line =
    wrapped && wrapped.trim().length > 0 ? wrapped : minimalRender(snapshot);
  process.stdout.write(line.endsWith("\n") ? line : `${line}\n`, done);
}

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  input += chunk;
});
process.stdin.on("end", () => {
  const done = () => process.exit(0);
  try {
    main(input, done);
  } catch {
    process.stdout.write("\n", done);
  }
});

setTimeout(() => process.exit(0), 6000);
