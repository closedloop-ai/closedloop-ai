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

export const SYSTEMD_UNIT_NAME = "closedloop.service";

const SYSTEMCTL = "systemctl";
const SYSTEMD_ESCAPE = /[\\"]/g;
const SYSTEMD_SPECIFIER = /%/g;

export type SystemdInput = {
  configHome: string;
  program: ServiceProgram;
  run: ServiceCommandRunner;
};

export function createSystemdServiceManager(
  input: SystemdInput
): ServiceManager {
  const unitPath = path.join(
    input.configHome,
    "systemd",
    "user",
    SYSTEMD_UNIT_NAME
  );
  const systemctl = async (...args: string[]) => {
    const result = await input.run(SYSTEMCTL, ["--user", ...args]);
    requireSuccess(`systemctl --user ${args[0]}`, result);
    return result;
  };
  const read = async (): Promise<ServiceState> => {
    const { stdout } = await systemctl(
      "show",
      SYSTEMD_UNIT_NAME,
      "--property=ActiveState,MainPID,UnitFileState"
    );
    const properties = new Map(
      stdout
        .split("\n")
        .filter((line) => line.includes("="))
        .map((line) => {
          const separator = line.indexOf("=");
          return [line.slice(0, separator), line.slice(separator + 1)] as const;
        })
    );
    const pid = Number(properties.get("MainPID") ?? 0);
    return {
      kind: ServiceManagerKind.Systemd,
      installed: properties.get("UnitFileState") === "enabled",
      running: properties.get("ActiveState") === "active",
      pid: pid > 0 ? pid : null,
    };
  };
  return {
    kind: ServiceManagerKind.Systemd,
    read,
    ensureRunning: async () => {
      const changed = writeFileIfChanged(unitPath, renderUnit(input.program));
      await systemctl("daemon-reload");
      await systemctl("enable", "--now", SYSTEMD_UNIT_NAME);
      if (changed) {
        await systemctl("restart", SYSTEMD_UNIT_NAME);
      }
    },
    stop: async () => {
      if (fs.existsSync(unitPath)) {
        await systemctl("disable", "--now", SYSTEMD_UNIT_NAME);
        fs.rmSync(unitPath, { force: true });
        await systemctl("daemon-reload");
      }
    },
  };
}

export function renderUnit(program: ServiceProgram): string {
  const environment = [`Environment=${quote(`PATH=${SERVICE_PATH}`)}`];
  if (program.dataDirOverride !== undefined) {
    environment.push(
      `Environment=${quote(`${DAEMON_HOME_ENV}=${program.dataDirOverride}`)}`
    );
  }
  return `[Unit]
Description=ClosedLoop capture daemon

[Service]
Type=simple
ExecStart=${quote(program.nodePath)} ${quote(program.cliPath)} daemon
${environment.join("\n")}
Restart=on-failure
RestartSec=${SERVICE_RESTART_DELAY_SECONDS}

[Install]
WantedBy=default.target
`;
}

function quote(value: string): string {
  const escaped = value
    .replace(SYSTEMD_ESCAPE, String.raw`\$&`)
    .replace(SYSTEMD_SPECIFIER, "%%");
  return `"${escaped}"`;
}
