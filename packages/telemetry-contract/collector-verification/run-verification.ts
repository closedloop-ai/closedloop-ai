import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { CollectorTailSamplingPolicy } from "../collector-tail-sampling-policy";
import {
  buildVerificationCollectorConfig,
  DEFAULT_VERIFICATION_ENDPOINTS,
  VERIFICATION_EXPORT_FLUSH_INTERVAL_MS,
} from "./otelcol-config";
import { buildScenarioTraces, type ScenarioCounts } from "./synthetic-otlp";
import {
  type DecisionMetrics,
  evaluateLegs,
  parseDecisionMetrics,
  settleExportedScenarioCounts,
  type VerificationEvaluation,
} from "./tail-sampling-metrics";

const execFileAsync = promisify(execFile);

export const OTELCOL_IMAGE = "otel/opentelemetry-collector-contrib:0.119.0";

export class DockerInfraError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DockerInfraError";
  }
}

export type RunVerificationOptions = {
  readonly counts?: ScenarioCounts;
  readonly image?: string;
  readonly baseTimeUnixNano?: bigint;
  readonly log?: (message: string) => void;
};

export type VerificationReport = {
  readonly image: string;
  readonly counts: ScenarioCounts;
  readonly totalSent: number;
  readonly evaluation: VerificationEvaluation;
  readonly rawMetrics: DecisionMetrics;
};

const DEFAULT_COUNTS: ScenarioCounts = {
  errors: 5,
  serverErrors: 5,
  slow: 5,
  baseline: 1000,
};

const EXPORT_SETTLE_POLL_MS = 5 * VERIFICATION_EXPORT_FLUSH_INTERVAL_MS;
const EXPORT_SETTLE_STABLE_READS = 2;
const EXPORT_SETTLE_MAX_READS = 40;

const DOCKER_PORT_LINE = /:(\d+)\s*$/m;

async function discoverHostPort(
  containerName: string,
  containerPort: number
): Promise<number> {
  const { stdout } = await execFileAsync("docker", [
    "port",
    containerName,
    `${containerPort}/tcp`,
  ]);
  const match = stdout.match(DOCKER_PORT_LINE);
  if (!match) {
    throw new Error(
      `could not resolve host port for container port ${containerPort}: ${stdout.trim()}`
    );
  }
  return Number(match[1]);
}

export async function dockerAvailable(): Promise<boolean> {
  try {
    await execFileAsync("docker", ["info", "--format", "{{.ServerVersion}}"], {
      timeout: 10_000,
    });
    return true;
  } catch {
    return false;
  }
}

function posixUserArgs(): string[] {
  const getuid = process.getuid?.bind(process);
  const getgid = process.getgid?.bind(process);
  if (getuid && getgid) {
    return ["--user", `${getuid()}:${getgid()}`];
  }
  return [];
}

async function waitForHttp(
  url: string,
  timeoutMs: number,
  log: (message: string) => void
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "unknown";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
      lastError = `status ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await delay(500);
  }
  log(`readiness wait for ${url} timed out: ${lastError}`);
  throw new Error(`Collector endpoint ${url} not ready: ${lastError}`);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decidedCount(metrics: DecisionMetrics, policyName: string): number {
  const entry = metrics.get(policyName);
  return entry ? entry.sampledTrue + entry.sampledFalse : 0;
}

async function scrapeMetrics(metricsUrl: string): Promise<DecisionMetrics> {
  const response = await fetch(metricsUrl);
  if (!response.ok) {
    throw new Error(`metrics scrape failed: status ${response.status}`);
  }
  return parseDecisionMetrics(await response.text());
}

export async function runVerification(
  options: RunVerificationOptions = {}
): Promise<VerificationReport> {
  const log = options.log ?? (() => undefined);
  const image = options.image ?? OTELCOL_IMAGE;
  const counts = options.counts ?? DEFAULT_COUNTS;

  const { payloads, payloadDelaysMs, manifest, totalSent } =
    buildScenarioTraces(counts, {
      baseTimeUnixNano:
        options.baseTimeUnixNano ?? BigInt(Date.now()) * 1_000_000n,
    });

  const scratchParent = verificationScratchParent();
  mkdirSync(scratchParent, { recursive: true });
  const workDir = mkdtempSync(join(scratchParent, "tail-sampling-verify-"));
  const configPath = join(workDir, "config.yaml");
  const outputDir = join(workDir, "output");
  const exportFileHostPath = join(outputDir, "traces.json");
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(configPath, buildVerificationCollectorConfig());
  writeFileSync(exportFileHostPath, "");
  const probeToken = randomUUID();
  writeFileSync(join(workDir, BIND_MOUNT_PROBE_FILE), probeToken);
  chmodSync(workDir, 0o755);
  chmodSync(outputDir, 0o777);

  const containerName = `tail-sampling-verify-${process.pid}`;
  let created = false;
  let started = false;
  try {
    log(`pulling ${image} (cached after first run)…`);
    try {
      await execFileAsync("docker", ["pull", image], { timeout: 180_000 });
    } catch (error) {
      throw new DockerInfraError(
        `docker pull ${image} failed (registry/network unreachable) — skipping verification`,
        { cause: error }
      );
    }

    log(`starting collector container ${containerName}…`);
    try {
      await execFileAsync("docker", [
        "create",
        "--name",
        containerName,
        "-p",
        `127.0.0.1::${DEFAULT_VERIFICATION_ENDPOINTS.otlpHttpPort}`,
        "-p",
        `127.0.0.1::${DEFAULT_VERIFICATION_ENDPOINTS.metricsPort}`,
        ...posixUserArgs(),
        "-v",
        `${workDir}:${CONTAINER_CONFIG_DIR}:ro`,
        "-v",
        `${outputDir}:/output`,
        image,
      ]);
    } catch (error) {
      throw classifyCreateFailure(error, workDir);
    }
    created = true;
    await assertBindMountVisible({
      containerName,
      hostPath: workDir,
      containerPath: `${CONTAINER_CONFIG_DIR}/${BIND_MOUNT_PROBE_FILE}`,
      token: probeToken,
    });
    await execFileAsync("docker", ["start", containerName]);
    started = true;

    const hostOtlpPort = await discoverHostPort(
      containerName,
      DEFAULT_VERIFICATION_ENDPOINTS.otlpHttpPort
    );
    const hostMetricsPort = await discoverHostPort(
      containerName,
      DEFAULT_VERIFICATION_ENDPOINTS.metricsPort
    );
    const metricsUrl = `http://127.0.0.1:${hostMetricsPort}/metrics`;
    const otlpUrl = `http://127.0.0.1:${hostOtlpPort}/v1/traces`;
    await waitForHttp(metricsUrl, 30_000, log);
    log("collector ready; sending synthetic traffic…");

    await sendPayloads(otlpUrl, payloads, payloadDelaysMs, log);
    log(
      `sent ${payloads.length} synthetic payloads for ${totalSent} traces; awaiting decisions…`
    );

    const metrics = await awaitDecisions({
      metricsUrl,
      policyName: CollectorTailSamplingPolicy.policyNames.baseline,
      totalSent,
      log,
    });

    const fileRetention = await settleExportedScenarioCounts({
      readExportFile: () => readFileSync(exportFileHostPath, "utf-8"),
      wait: () => delay(EXPORT_SETTLE_POLL_MS),
      stableReads: EXPORT_SETTLE_STABLE_READS,
      maxReads: EXPORT_SETTLE_MAX_READS,
    });
    const evaluation = evaluateLegs({
      manifest,
      metrics,
      fileRetention,
      totalSent,
    });

    return { image, counts, totalSent, evaluation, rawMetrics: metrics };
  } catch (error) {
    if (started) {
      await captureLogs(containerName, log);
    }
    throw error;
  } finally {
    if (created) {
      await execFileAsync("docker", ["rm", "-f", containerName]).catch(
        () => undefined
      );
    }
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function sendPayloads(
  otlpUrl: string,
  payloads: readonly { resourceSpans: readonly unknown[] }[],
  payloadDelaysMs: readonly number[],
  log: (message: string) => void
): Promise<void> {
  for (const [index, payload] of payloads.entries()) {
    const delayBeforeMs = payloadDelaysMs[index] ?? 0;
    if (delayBeforeMs > 0) {
      log(`waiting ${delayBeforeMs}ms before synthetic payload ${index + 1}`);
      await delay(delayBeforeMs);
    }
    const response = await fetch(otlpUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      throw new Error(`OTLP export rejected: status ${response.status}`);
    }
  }
}

async function awaitDecisions(args: {
  metricsUrl: string;
  policyName: string;
  totalSent: number;
  log: (message: string) => void;
}): Promise<DecisionMetrics> {
  const decisionWaitMs = CollectorTailSamplingPolicy.decisionWaitSeconds * 1000;
  await delay(decisionWaitMs);

  const deadline = Date.now() + decisionWaitMs + 30_000;
  let latest: DecisionMetrics = new Map();
  while (Date.now() < deadline) {
    latest = await scrapeMetrics(args.metricsUrl);
    if (decidedCount(latest, args.policyName) >= args.totalSent) {
      return latest;
    }
    await delay(1000);
  }
  args.log(
    `decision wait reached deadline; decided ${decidedCount(latest, args.policyName)}/${args.totalSent}`
  );
  return latest;
}

async function captureLogs(
  containerName: string,
  log: (message: string) => void
): Promise<void> {
  try {
    const { stdout, stderr } = await execFileAsync("docker", [
      "logs",
      containerName,
    ]);
    log(`--- collector logs ---\n${stdout}\n${stderr}\n----------------------`);
  } catch {}
}

const CONTAINER_CONFIG_DIR = "/etc/otelcol-contrib";

const BIND_MOUNT_PROBE_FILE = "bind-mount-probe";

function verificationScratchParent(): string {
  return join(homedir(), ".cache");
}

export async function assertBindMountVisible(args: {
  readonly containerName: string;
  readonly hostPath: string;
  readonly containerPath: string;
  readonly token: string;
  readonly dockerCp?: (source: string) => Promise<string>;
}): Promise<void> {
  const dockerCp =
    args.dockerCp ??
    (async (source: string) =>
      (await execFileAsync("docker", ["cp", source, "-"])).stdout);
  const source = `${args.containerName}:${args.containerPath}`;
  let readBack: string;
  try {
    readBack = await dockerCp(source);
  } catch (error) {
    const missing = dockerErrorDetail(error).match(DOCKER_CP_MISSING_FILE);
    if (missing?.[1] === args.containerPath) {
      throw new BindMountNotVisibleError(
        args.hostPath,
        `${args.containerPath} is missing inside the container, so otelcol would boot with an empty config dir and fail with a misleading "cannot resolve the configuration"`,
        error
      );
    }
    throw new Error(
      `bind-mount probe \`docker cp ${source} -\` failed: ${dockerErrorDetail(error)}`,
      { cause: error }
    );
  }
  if (!readBack.includes(args.token)) {
    throw new BindMountNotVisibleError(
      args.hostPath,
      `${args.containerPath} came back without this run's probe token, so the daemon served a file from the image layer rather than the mounted dir`
    );
  }
}

export class BindMountNotVisibleError extends Error {
  constructor(hostPath: string, symptom: string, cause?: unknown) {
    super(
      [
        `the Docker daemon cannot see the bind-mount source ${hostPath} (${symptom}).`,
        "The daemon runs in a VM that shares only selected host directories (Dory, colima, Docker Desktop) and this path is not one of them.",
        `Remedy: share ${dirname(hostPath)}, or a parent of it such as your home directory, with the Docker VM, then re-run.`,
        ...(cause === undefined
          ? []
          : [`docker said: ${dockerErrorDetail(cause)}`]),
      ].join("\n"),
      { cause }
    );
    this.name = "BindMountNotVisibleError";
  }
}

const DOCKER_CP_MISSING_FILE = /Could not find the file (\S+) in container/;

const DOCKER_CREATE_MOUNT_REJECTED =
  /Mounts denied|bind source path does not exist/i;

function dockerErrorDetail(error: unknown): string {
  return error instanceof Error ? error.message.trim() : String(error);
}

function classifyCreateFailure(error: unknown, hostPath: string): unknown {
  return DOCKER_CREATE_MOUNT_REJECTED.test(dockerErrorDetail(error))
    ? new BindMountNotVisibleError(
        hostPath,
        "docker create rejected the bind mount",
        error
      )
    : error;
}
