import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

export const FAKE_FEED_UPDATE_VERSION = "99.0.0";

const FAKE_ARTIFACT_NAME = "Closedloop-99.0.0-fake.zip";

export type FakeUpdateFeed = {
  url: string;
  channelRequestCount: () => number;
  channelRequestHeaders: () => http.IncomingHttpHeaders[];
  failChannelRequests: () => void;
  close: () => Promise<void>;
};

function buildChannelYml(
  version: string,
  artifactName: string,
  sha512: string,
  size: number
): string {
  const releaseDate = new Date("2099-01-01T00:00:00.000Z").toISOString();
  return [
    `version: ${version}`,
    "files:",
    `  - url: ${artifactName}`,
    `    sha512: ${sha512}`,
    `    size: ${size}`,
    `path: ${artifactName}`,
    `sha512: ${sha512}`,
    `releaseDate: '${releaseDate}'`,
    "",
  ].join("\n");
}

export async function startFakeUpdateFeed(): Promise<FakeUpdateFeed> {
  const artifact = Buffer.alloc(4096, 7);
  const sha512 = crypto.createHash("sha512").update(artifact).digest("base64");
  const size = artifact.length;
  const ymlBody = buildChannelYml(
    FAKE_FEED_UPDATE_VERSION,
    FAKE_ARTIFACT_NAME,
    sha512,
    size
  );

  const channelHeaders: http.IncomingHttpHeaders[] = [];
  let failChannel = false;

  const server = http.createServer((req, res) => {
    const pathname = (req.url ?? "/").split("?")[0];
    if (pathname.endsWith(".yml")) {
      channelHeaders.push(req.headers);
      if (failChannel) {
        res.writeHead(500, { "content-type": "text/plain" });
        res.end("feed unavailable");
        return;
      }
      res.writeHead(200, { "content-type": "application/x-yaml" });
      res.end(ymlBody);
      return;
    }
    if (pathname.endsWith(`/${FAKE_ARTIFACT_NAME}`)) {
      res.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-length": String(size),
      });
      res.end(artifact);
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const { port } = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;

  return {
    url,
    channelRequestCount: () => channelHeaders.length,
    channelRequestHeaders: () => [...channelHeaders],
    failChannelRequests: () => {
      failChannel = true;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
