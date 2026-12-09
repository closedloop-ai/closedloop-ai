import fs from "node:fs";
import path from "node:path";
import { DAEMON_HOME_ENV } from "@repo/api/src/types/session-mesh-local";
import type { ServiceCommandRunner } from "./service-command.js";
import { writeFileIfChanged } from "./service-file.js";
import {
  requireSuccess,
  SERVICE_PATH,
  SERVICE_RESTART_DELAY_SECONDS,
  type ServiceManager,
  ServiceManagerKind,
  type ServiceProgram,
  type ServiceState,
} from "./service-manager.js";

export const LAUNCHD_LABEL = "ai.closedloop.daemon";

const LAUNCHCTL = "/bin/launchctl";
const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
};
const XML_SPECIAL = /[&<>]/g;
const RUNNING_STATE = /^\s*state = running$/m;
const PID_LINE = /^\s*pid = (\d+)$/m;

export type LaunchdInput = {
  homeDir: string;
  uid: number;
  logPath: string;
  program: ServiceProgram;
  run: ServiceCommandRunner;
};

export function createLaunchdServiceManager(
  input: LaunchdInput
): ServiceManager {
  const plistPath = path.join(
    input.homeDir,
    "Library",
    "LaunchAgents",
    `${LAUNCHD_LABEL}.plist`
  );
  const domain = `gui/${input.uid}`;
  const target = `${domain}/${LAUNCHD_LABEL}`;
  const print = () => input.run(LAUNCHCTL, ["print", target]);
  const bootstrap = async () => {
    requireSuccess(
      "launchctl bootstrap",
      await input.run(LAUNCHCTL, ["bootstrap", domain, plistPath])
    );
  };
  const bootout = async () => {
    requireSuccess(
      "launchctl bootout",
      await input.run(LAUNCHCTL, ["bootout", target])
    );
  };
  return {
    kind: ServiceManagerKind.Launchd,
    ensureRunning: async () => {
      fs.mkdirSync(path.dirname(input.logPath), {
        recursive: true,
        mode: 0o700,
      });
      const changed = writeFileIfChanged(plistPath, renderPlist(input));
      const loaded = (await print()).status === 0;
      if (loaded && !changed) {
        requireSuccess(
          "launchctl kickstart",
          await input.run(LAUNCHCTL, ["kickstart", target])
        );
        return;
      }
      if (loaded) {
        await bootout();
      }
      await bootstrap();
    },
    stop: async () => {
      if ((await print()).status === 0) {
        await bootout();
      }
      fs.rmSync(plistPath, { force: true });
    },
    read: async (): Promise<ServiceState> => {
      const result = await print();
      const loaded = result.status === 0;
      const pid = loaded ? PID_LINE.exec(result.stdout)?.[1] : undefined;
      return {
        kind: ServiceManagerKind.Launchd,
        installed: loaded || fs.existsSync(plistPath),
        running: loaded && RUNNING_STATE.test(result.stdout),
        pid: pid === undefined ? null : Number(pid),
      };
    },
  };
}

export function renderPlist(input: LaunchdInput): string {
  const { program, logPath } = input;
  const environment: [string, string][] = [["PATH", SERVICE_PATH]];
  if (program.dataDirOverride !== undefined) {
    environment.push([DAEMON_HOME_ENV, program.dataDirOverride]);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(program.nodePath)}</string>
    <string>${xml(program.cliPath)}</string>
    <string>daemon</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${environment
  .map(
    ([key, value]) =>
      `    <key>${xml(key)}</key>\n    <string>${xml(value)}</string>`
  )
  .join("\n")}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>${SERVICE_RESTART_DELAY_SECONDS}</integer>
  <key>StandardOutPath</key>
  <string>${xml(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(logPath)}</string>
</dict>
</plist>
`;
}

function xml(value: string): string {
  return value.replace(XML_SPECIAL, (char) => XML_ESCAPES[char] ?? char);
}
