import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { withoutTracerPreload } from "../packages/vitest-config/tracer-preload-tokens.mjs";

/**
 * Turn a command line into the arguments `spawn` needs on this platform.
 *
 * On POSIX the command is executed directly, so no argument is ever re-parsed
 * by a shell. On Windows a workspace binary is a `cmd`/`ps1` shim that Node
 * refuses to execute without a command interpreter (node:child_process,
 * "Spawning .bat and .cmd files on Windows") — the same failure the `pnpm.cmd`
 * branches in `scripts/verify.ts` and `scripts/mutation/run.mjs` exist for. So
 * `pnpm --filter @repo/api build` would have exited through the error handler
 * below before tsc started (ISS-8775 review, whitlockk + codex). This wrapper takes
 * an arbitrary command, so there is no one extension to append; the command goes
 * through the shell instead, with anything cmd.exe would re-interpret quoted
 * first.
 *
 * @param {NodeJS.Platform} platform
 * @param {string} command
 * @param {string[]} args
 * @returns {{ command: string, args: string[], shell: boolean }}
 */
export function spawnPlanFor(platform, command, args) {
  if (platform !== "win32") {
    return { command, args, shell: false };
  }
  return {
    command: quoteForCommandShell(command),
    args: args.map(quoteForCommandShell),
    shell: true,
  };
}

/**
 * `spawn` does no quoting of its own once `shell` is on — it joins the command
 * and arguments into one string — so a path with a space would arrive at cmd.exe
 * as two tokens.
 *
 * @param {string} value
 * @returns {string}
 */
function quoteForCommandShell(value) {
  if (!COMMAND_SHELL_METACHARACTER.test(value)) {
    return value;
  }
  return `"${value.replaceAll('"', '\\"')}"`;
}

function main() {
  const [command, ...args] = process.argv.slice(2);

  if (command === undefined) {
    process.stderr.write(
      "run-untraced: expected a command to run, e.g. `node scripts/run-untraced.mjs tsc -p tsconfig.build.json`\n"
    );
    process.exit(1);
  }

  const plan = spawnPlanFor(process.platform, command, args);
  const child = spawn(plan.command, plan.args, {
    env: withoutTracerPreload(process.env),
    shell: plan.shell,
    stdio: "inherit",
  });

  child.on("error", (error) => {
    process.stderr.write(
      `run-untraced: failed to start ${command}: ${error}\n`
    );
    process.exit(1);
  });

  child.on("exit", (code, signal) => {
    process.exit(code ?? (signal === null ? 1 : 128));
  });
}

const COMMAND_SHELL_METACHARACTER = /[\s"^&|<>()%!]/;

if (
  process.argv[1] !== undefined &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main();
}
