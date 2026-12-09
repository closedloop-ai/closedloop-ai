export const EXPECTED_BRANCHES_LIST_STORIES = 26;

export function branchesListPlayResult(events, storyId) {
  const playError = events.find(
    (event) =>
      event.type === "playFunctionThrewException" ||
      event.type === "unhandledErrorsWhilePlaying" ||
      event.type === "storyThrewException"
  );
  if (playError) {
    return { passed: false, reason: `${playError.type}: ${playError.message}` };
  }
  const finished = events.find(
    (event) => event.type === "storyFinished" && event.storyId === storyId
  );
  if (!finished) {
    return { passed: false, reason: "storyFinished was not observed" };
  }
  if (finished.status !== "success") {
    return { passed: false, reason: `storyFinished: ${finished.status}` };
  }
  return { passed: true };
}

export async function verifyBranchesListStories(stories, verifyStory, report) {
  const failures = [];
  for (const story of stories) {
    let result;
    try {
      result = await verifyStory(story);
    } catch (error) {
      result = {
        passed: false,
        reason: String(error?.message ?? error).split("\n")[0],
      };
    }
    report(story, result);
    if (!result.passed) {
      failures.push(story.id);
    }
  }
  return failures;
}

export async function launchPlaysBrowser({
  platform,
  chromium,
  spawn,
  port,
  playwrightCore,
  timeoutMs,
}) {
  if (platform !== "darwin") {
    return {
      browser: await chromium.launch({ headless: true }),
      stop: async () => undefined,
    };
  }
  const image = `mcr.microsoft.com/playwright:v${playwrightCore.version}-noble`;
  const needsDocker = (detail) =>
    new Error(
      `On macOS the Branches plays run in CI's Linux Chromium (${image}), which needs Docker running: ${detail}`
    );

  const inspect = await runDocker(spawn, ["image", "inspect", image]);
  if (inspect.code !== 0) {
    if (!inspect.output.includes("No such image")) {
      throw needsDocker(dockerFailure("docker image inspect", inspect));
    }
    const pull = await runDocker(spawn, ["pull", image], "inherit");
    if (pull.code !== 0) {
      throw new Error(
        `Could not pull ${image} for the macOS Branches plays: ${dockerFailure("docker pull", pull)}`
      );
    }
  }
  const name = `branches-plays-${port}`;
  const server = spawn(
    "docker",
    [
      "run",
      "--rm",
      "--init",
      "--name",
      name,
      "--publish",
      `127.0.0.1:${port}:${port}`,
      "--volume",
      `${playwrightCore.dir}:/playwright-core:ro`,
      image,
      "node",
      "/playwright-core/cli.js",
      "run-server",
      "--port",
      String(port),
      "--host",
      "0.0.0.0",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  const stop = async () => {
    server.kill();
    const removal = await runDocker(spawn, ["rm", "--force", name]);
    if (removal.code !== 0 && !removal.output.includes("No such container")) {
      throw new Error(
        `Could not remove the ${name} container: ${dockerFailure("docker rm", removal)}`
      );
    }
  };
  try {
    await waitForPlaywrightServer(server, timeoutMs);
    const browser = await chromium.connect(`ws://127.0.0.1:${port}/`, {
      exposeNetwork: "<loopback>",
    });
    return { browser, stop };
  } catch (error) {
    const cleanup = await stop().then(
      () => "",
      (stopError) => `; ${stopError.message}`
    );
    throw needsDocker(`${error?.message ?? error}${cleanup}`);
  }
}

function runDocker(spawn, args, stdout = "ignore") {
  return new Promise((resolve) => {
    const child = spawn("docker", args, { stdio: ["ignore", stdout, "pipe"] });
    let output = "";
    child.stderr.on("data", (chunk) => {
      output = `${output}${chunk}`.slice(-4000);
    });
    child.once("error", (error) => resolve({ code: null, output, error }));
    child.once("close", (code) => resolve({ code, output }));
  });
}

function dockerFailure(command, result) {
  return (
    result.error?.message ??
    `${command} exited ${result.code}: ${result.output}`
  );
}

function waitForPlaywrightServer(server, timeoutMs) {
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(
      () => reject(new Error(`no server after ${timeoutMs} ms: ${output}`)),
      timeoutMs
    );
    const settle = (settler, value) => {
      clearTimeout(timer);
      settler(value);
    };
    for (const stream of [server.stdout, server.stderr]) {
      stream.on("data", (chunk) => {
        output = `${output}${chunk}`.slice(-4000);
        if (output.includes("Listening on ")) {
          settle(resolve);
        }
      });
    }
    server.once("error", (error) => settle(reject, error));

    server.once("close", (code) =>
      settle(reject, new Error(`docker exited ${code}: ${output}`))
    );
  });
}
