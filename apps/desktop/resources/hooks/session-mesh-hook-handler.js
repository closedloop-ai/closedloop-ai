#!/usr/bin/env node
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const hookType = process.argv[2] || "unknown";
const harness = ["codex", "grok"].includes(process.argv[3])
  ? process.argv[3]
  : "claude";
const isCommand = hookType === "MeshCommand";
const HOOK_PATHS = {
  claude: "/api/session-mesh/hook",
  codex: "/api/session-mesh/codex-hook",
  grok: "/api/session-mesh/grok-hook",
};
const SESSION_VARIABLES = {
  claude: "CLAUDE_CODE_SESSION_ID",
  codex: "CODEX_THREAD_ID",
  grok: "GROK_SESSION_ID",
};
const isWatcher = hookType === "AwaitWake";
const armsWake =
  hookType === "SessionStart" &&
  harness === "claude" &&
  process.argv[5] === "wake";
const asyncContext =
  process.argv[4] === "async" &&
  ["SessionStart", "UserPromptSubmit", "PreToolUse", "SubagentStart"].includes(
    hookType
  );
const port = Number.parseInt(process.env.CLAUDE_DASHBOARD_PORT || "4820", 10);
function failOpen(reason) {
  if (isWatcher) {
    process.exit(0);
  } else if (isCommand) {
    process.stdout.write(JSON.stringify({ ok: false, error: reason }), () =>
      process.exit(1)
    );
  } else if (hookType === "Stop" || hookType === "SubagentStop") {
    process.stdout.write("{}", () => process.exit(0));
  } else {
    process.exit(0);
  }
}
let token;
try {
  token = fs
    .readFileSync(
      path.join(path.dirname(process.argv[1]), "local-token"),
      "utf8"
    )
    .trim();
} catch {
  failOpen("Desktop Mesh is unavailable: no local installation token");
}
function shellSessionId() {
  const id = process.env[SESSION_VARIABLES[harness]];
  return typeof id === "string" && id.length > 0 && id.length <= 500
    ? id
    : undefined;
}
function post(event, data, timeout, complete) {
  const payload = JSON.stringify({ harness, hook_type: event, data });
  let settled = false;
  const abort = (reason) => {
    if (!settled) {
      settled = true;
      failOpen(reason);
    }
  };
  const request = http.request(
    {
      hostname: "127.0.0.1",
      port,
      path: HOOK_PATHS[harness],
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(payload),
        "x-session-mesh-token": token,
      },
      timeout,
    },
    (response) => {
      const chunks = [];
      let bytes = 0;
      response.on("data", (chunk) => {
        if (settled) {
          return;
        }
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytes += buffer.length;
        if (bytes > 1024 * 1024) {
          abort("Desktop Mesh response exceeds 1 MiB limit");
          response.destroy();
          return;
        }
        chunks.push(buffer);
      });
      response.on("error", () => abort("Desktop Mesh response interrupted"));
      response.on("end", () => {
        if (settled) {
          return;
        }
        let result;
        try {
          result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          abort("Invalid Desktop response");
          return;
        }
        settled = true;
        complete(result);
      });
    }
  );
  request.on("error", () => abort("Desktop Mesh listener is unavailable"));
  request.on("timeout", () => {
    abort("Desktop Mesh listener timed out");
    request.destroy();
  });
  request.end(payload);
}
function watch(data) {
  if (
    harness !== "claude" ||
    typeof data.session_id !== "string" ||
    !data.session_id ||
    typeof data.agent_id === "string"
  ) {
    process.exit(0);
  }
  post("AwaitWake", { session_id: data.session_id }, 4000, (result) => {
    if (result.ok && typeof result.wake === "string" && result.wake) {
      process.stderr.write(`${result.wake.slice(0, 2000)}\n`, () =>
        process.exit(2)
      );
      return;
    }
    process.exit(0);
  });
}
function deliver(result) {
  if (isCommand) {
    if (!(result.ok && Object.hasOwn(result, "commandResult"))) {
      failOpen(
        typeof result.error === "string" && result.error
          ? result.error.slice(0, 300)
          : "Desktop could not complete the Mesh command; verify the session is registered and the app is signed in"
      );
      return;
    }
    process.stdout.write(JSON.stringify(result), () => process.exit(0));
    return;
  }
  if (!(result.ok && result.additionalContext)) {
    failOpen("No native context available");
    return;
  }
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: hookType,
        additionalContext: result.additionalContext,
      },
    }),
    () => {
      if (!result.receipt) {
        process.exit(0);
        return;
      }
      post("ContextDelivered", { receipt: result.receipt }, 50, () =>
        process.exit(0)
      );
    }
  );
}
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  if (input.length + chunk.length > 8 * 1024 * 1024) {
    failOpen("Hook input too large");
    return;
  }
  input += chunk;
});
process.stdin.on("end", () => {
  let data;
  try {
    data = JSON.parse(input);
  } catch {
    failOpen("Invalid hook input");
    return;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    failOpen("Invalid hook input");
    return;
  }
  if (isWatcher) {
    watch(data);
    return;
  }
  if (!isCommand && isForeignLifecycleEvent()) {
    failOpen("Not this session's lifecycle event");
    return;
  }
  if (isCommand) {
    const sessionId = shellSessionId();
    if (sessionId) {
      data = {
        ...data,
        agentId:
          typeof data.agentId === "string" && data.agentId
            ? data.agentId
            : `${harness}:${sessionId}`,
        sessionId,
        cwd: process.cwd(),
      };
    }
  }
  if (armsWake) {
    data = { ...data, mesh_wake_armed: true };
  }
  post(hookType, data, isCommand ? 5000 : 100, (result) => {
    if (
      asyncContext &&
      result.ok &&
      !result.additionalContext &&
      result.awaitContext !== false
    ) {
      post(
        "AwaitContext",
        {
          session_id: data.session_id,
          ...(typeof data.agent_id === "string"
            ? { agent_id: data.agent_id }
            : {}),
        },
        5500,
        deliver
      );
    } else {
      deliver(result);
    }
  });
});
function isForeignLifecycleEvent() {
  return harness === "claude" && Boolean(process.env.GROK_HOOK_EVENT);
}
const deadline = asyncContext ? 6500 : 150;
setTimeout(
  () => failOpen("Desktop Mesh hook deadline reached"),
  isCommand || isWatcher ? 5500 : deadline
).unref();
