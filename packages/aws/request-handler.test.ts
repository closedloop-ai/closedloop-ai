import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  GetObjectCommand,
  HeadBucketCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  boundedRequestHandler,
  CONTROL_PLANE_BOUNDS,
  MAX_EFFECTIVE_IDLE_TIMEOUT_MS,
  STREAMING_BOUNDS,
} from "./request-handler";

const TIMEOUT_ERROR_MESSAGE = /timed out|did not establish a connection/i;

const ELAPSED_CEILING_MESSAGE = /exceeded the configured \d+ ms requestTimeout/;

let silentServer: Server;
let silentEndpoint: string;

let stallingServer: Server;
let stallingEndpoint: string;

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

async function shutdown(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

beforeAll(async () => {
  silentServer = createServer(() => {});
  stallingServer = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "application/octet-stream" });
    response.write("first-chunk");
  });
  silentEndpoint = await listen(silentServer);
  stallingEndpoint = await listen(stallingServer);
});

afterAll(async () => {
  await shutdown(silentServer);
  await shutdown(stallingServer);
});

describe("boundedRequestHandler", () => {
  it("aborts a request whose socket connects and then goes silent", async () => {
    const client = new S3Client({
      region: "us-east-1",
      endpoint: silentEndpoint,
      forcePathStyle: true,
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
      maxAttempts: 1,
      requestHandler: boundedRequestHandler({
        connectionTimeoutMs: 2000,
        idleTimeoutMs: 50,
      }),
    });

    await expect(
      client.send(new HeadBucketCommand({ Bucket: "any-bucket" }))
    ).rejects.toThrow(TIMEOUT_ERROR_MESSAGE);

    client.destroy();
  });

  it("makes a total-elapsed ceiling abort rather than merely warn", async () => {
    const client = new S3Client({
      region: "us-east-1",
      endpoint: silentEndpoint,
      forcePathStyle: true,
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
      maxAttempts: 1,
      requestHandler: boundedRequestHandler({
        connectionTimeoutMs: 2000,
        idleTimeoutMs: 5000,
        totalTimeoutMs: 50,
      }),
    });

    await expect(
      client.send(new HeadBucketCommand({ Bucket: "any-bucket" }))
    ).rejects.toThrow(ELAPSED_CEILING_MESSAGE);

    client.destroy();
  });

  it("refuses an idle bound the SDK would never arm", () => {
    expect(() =>
      boundedRequestHandler({
        connectionTimeoutMs: 3000,
        idleTimeoutMs: MAX_EFFECTIVE_IDLE_TIMEOUT_MS,
      })
    ).toThrow(RangeError);

    expect(() =>
      boundedRequestHandler({ connectionTimeoutMs: 3000, idleTimeoutMs: 0 })
    ).toThrow(RangeError);
  });

  it("refuses a connect bound that leaves agent queueing unbounded", () => {
    expect(() =>
      boundedRequestHandler({ connectionTimeoutMs: 0, idleTimeoutMs: 5000 })
    ).toThrow(RangeError);

    expect(() =>
      boundedRequestHandler({ connectionTimeoutMs: -1, idleTimeoutMs: 5000 })
    ).toThrow(RangeError);
  });

  it("refuses an elapsed ceiling that reads as one but never fires", () => {
    expect(() =>
      boundedRequestHandler({
        connectionTimeoutMs: 3000,
        idleTimeoutMs: 5000,
        totalTimeoutMs: 0,
      })
    ).toThrow(RangeError);

    expect(() =>
      boundedRequestHandler({
        connectionTimeoutMs: 3000,
        idleTimeoutMs: 5000,
        totalTimeoutMs: -1,
      })
    ).toThrow(RangeError);
  });

  it("omits the total-elapsed ceiling when the caller declares none", () => {
    const config = boundedRequestHandler({
      connectionTimeoutMs: 10_000,
      idleTimeoutMs: 5000,
    });

    expect(config.requestTimeout).toBeUndefined();
    expect(config.throwOnRequestTimeout).toBeUndefined();
    expect(config.socketTimeout).toBe(5000);
  });
});

describe("request bound presets", () => {
  it("gives every preset an idle bound the SDK actually arms", () => {
    for (const bounds of [CONTROL_PLANE_BOUNDS, STREAMING_BOUNDS]) {
      const config = boundedRequestHandler(bounds);
      expect(config.socketTimeout).toBeGreaterThan(0);
      expect(config.connectionTimeout).toBeGreaterThan(0);
      expect(config.socketTimeout).toBeLessThan(MAX_EFFECTIVE_IDLE_TIMEOUT_MS);
    }
  });

  it(
    "aborts a streaming body that stalls after the response headers arrive",
    async () => {
      const client = new S3Client({
        region: "us-east-1",
        endpoint: stallingEndpoint,
        forcePathStyle: true,
        credentials: { accessKeyId: "test", secretAccessKey: "test" },
        maxAttempts: 1,
        requestHandler: boundedRequestHandler(STREAMING_BOUNDS),
      });

      await expect(
        client
          .send(new GetObjectCommand({ Bucket: "any-bucket", Key: "any-key" }))
          .then((response) => response.Body?.transformToString())
      ).rejects.toThrow();

      client.destroy();
    },
    STREAMING_BOUNDS.idleTimeoutMs + 15_000
  );

  it("keeps three control-plane attempts inside a 60s request ceiling", () => {
    const config = boundedRequestHandler(CONTROL_PLANE_BOUNDS);
    const worstCaseAttemptMs =
      config.connectionTimeout + (config.requestTimeout ?? 0);

    expect(config.requestTimeout).toBeGreaterThan(0);
    expect(worstCaseAttemptMs * 3).toBeLessThan(60_000);
  });

  it("lets a healthy stream outlive any elapsed ceiling", () => {
    const config = boundedRequestHandler(STREAMING_BOUNDS);

    expect(config.requestTimeout).toBeUndefined();
    expect(config.socketTimeout).toBeGreaterThan(0);
  });
});
