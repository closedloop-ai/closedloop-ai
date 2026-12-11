import { readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertBindMountVisible,
  BIND_MOUNT_PROBE_FILE,
  BindMountNotVisibleError,
  makeVisibleBindSource,
} from "./bind-mount-visibility";

const IMAGE = "postgres:16";

describe("bind-mount visibility (ISS-10032)", () => {
  const created: string[] = [];

  afterEach(async () => {
    for (const dir of created.splice(0)) {
      await rm(dir, { force: true, recursive: true });
    }
  });

  async function scratch(): Promise<string> {
    const dir = await makeVisibleBindSource("iss10032-");
    created.push(dir);
    return dir;
  }

  it("anchors the bind source under $HOME, not os.tmpdir()", async () => {
    const dir = await scratch();

    expect(dir.startsWith(path.join(homedir(), ".cache") + path.sep)).toBe(
      true
    );
    expect(dir.startsWith(tmpdir())).toBe(false);
  });

  it("stays silent when the probe reads this run's token back out of the source", async () => {
    const dir = await scratch();
    const probed: string[] = [];

    await expect(
      assertBindMountVisible({
        hostPath: dir,
        image: IMAGE,
        readProbe: async (hostPath, image) => {
          probed.push(`${image}:${hostPath}`);
          return await readFile(
            path.join(hostPath, BIND_MOUNT_PROBE_FILE),
            "utf-8"
          );
        },
      })
    ).resolves.toBeUndefined();

    expect(probed).toEqual([`${IMAGE}:${dir}`]);
  });

  it("refuses when the probe comes back empty, naming the empty mount", async () => {
    const dir = await scratch();

    const refusal = assertBindMountVisible({
      hostPath: dir,
      image: IMAGE,
      readProbe: () => Promise.resolve(""),
    });

    await expect(refusal).rejects.toBeInstanceOf(BindMountNotVisibleError);
    await expect(refusal).rejects.toThrow(
      `cannot see the bind-mount source ${dir} `
    );
    await expect(refusal).rejects.toThrow(
      `${BIND_MOUNT_PROBE_FILE} came back empty from inside the container`
    );
    await expect(refusal).rejects.toThrow(`Remedy: share ${path.dirname(dir)}`);
  });

  it("refuses a non-empty read as a stale source, not as an empty mount", async () => {
    const dir = await scratch();
    const foreignToken = "6f1b0c2e-0000-4000-8000-000000000000";

    const refusal = assertBindMountVisible({
      hostPath: dir,
      image: IMAGE,
      readProbe: () => Promise.resolve(`${foreignToken}\n`),
    });

    await expect(refusal).rejects.toBeInstanceOf(BindMountNotVisibleError);
    await expect(refusal).rejects.toThrow(foreignToken);
    await expect(refusal).rejects.toThrow(
      "instead of this run's token, so the daemon mounted a different or stale directory"
    );
    await expect(refusal).rejects.not.toThrow("came back empty");
    await expect(refusal).rejects.toThrow(`Remedy: share ${path.dirname(dir)}`);
  });

  it("truncates a long foreign read in the refusal", async () => {
    const dir = await scratch();

    const refusal = assertBindMountVisible({
      hostPath: dir,
      image: IMAGE,
      readProbe: () => Promise.resolve("x".repeat(500)),
    });

    await expect(refusal).rejects.toThrow(`"${"x".repeat(80)}"`);
    await expect(refusal).rejects.not.toThrow("x".repeat(81));
  });

  it("propagates a failure of the probe command itself rather than calling it an unshared mount", async () => {
    const dir = await scratch();
    const daemonText =
      "Cannot connect to the Docker daemon at unix:///var/run/docker.sock.";

    const failure = assertBindMountVisible({
      hostPath: dir,
      image: IMAGE,
      readProbe: () => Promise.reject(new Error(daemonText)),
    });

    await expect(failure).rejects.not.toBeInstanceOf(BindMountNotVisibleError);
    await expect(failure).rejects.toThrow(daemonText);
  });
});
