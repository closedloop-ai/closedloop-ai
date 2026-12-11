import { execFile } from "node:child_process";

export type ServiceCommandResult = {
  status: number;
  stdout: string;
  stderr: string;
};

export type ServiceCommandRunner = (
  file: string,
  args: readonly string[]
) => Promise<ServiceCommandResult>;

const SERVICE_COMMAND_TIMEOUT_MS = 180_000;
const SERVICE_COMMAND_MAX_BUFFER_BYTES = 4 * 1024 * 1024;
const COMMAND_NOT_FOUND_STATUS = 127;

export const runServiceCommand: ServiceCommandRunner = (file, args) =>
  new Promise((resolve) => {
    execFile(
      file,
      [...args],
      {
        encoding: "utf8",
        timeout: SERVICE_COMMAND_TIMEOUT_MS,
        maxBuffer: SERVICE_COMMAND_MAX_BUFFER_BYTES,
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ status: 0, stdout, stderr });
          return;
        }
        resolve({
          status:
            typeof error.code === "number"
              ? error.code
              : COMMAND_NOT_FOUND_STATUS,
          stdout,
          stderr: stderr || error.message,
        });
      }
    );
  });
