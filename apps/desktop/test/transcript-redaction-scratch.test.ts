import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  redactSecrets,
  SECRET_PATTERN_LABELS,
} from "@repo/lib/security/redact-secrets";
import { redactJsonlTranscriptByteChunks } from "@repo/lib/security/redacted-jsonl-transcript";
import {
  createTranscriptWorkingMemory,
  TRANSCRIPT_STREAM_CHUNK_BYTES,
  type TranscriptBufferAccount,
  type TranscriptStreamingOptions,
} from "@repo/lib/security/transcript-redaction-stream";
import { test } from "vitest";
import {
  createTranscriptRedactionScratch,
  sweepTranscriptRedactionScratch,
} from "../src/main/transcript-sync/transcript-redaction-scratch.js";
import { deferred } from "./deferred.js";

const MIB = 1024 * 1024;
const SCRATCH_ROOT_PREFIX = "transcript-scratch-test-";

test("streams a 64 MiB record within the redactor's accounted 4 MiB working buffer budget", {
  timeout: 120_000,
}, async () => {
  await withRoot(async (root) => {
    const recordBytes = 64 * MIB;
    const inputBlock = Buffer.alloc(TRANSCRIPT_STREAM_CHUNK_BYTES, "z");
    const finalBlock = Buffer.from(inputBlock);
    finalBlock[finalBlock.length - 1] = 10;
    function* input() {
      for (
        let offset = inputBlock.length;
        offset < recordBytes;
        offset += inputBlock.length
      ) {
        yield inputBlock;
      }
      yield finalBlock;
    }
    const memory = createTranscriptWorkingMemory();
    const scratch = await createTranscriptRedactionScratch(root, memory);
    try {
      let emitted = 0;
      let lineFeeds = 0;
      for await (const chunk of redactJsonlTranscriptByteChunks(input(), {
        memory,
        openScratch: scratch.openFile,
      })) {
        emitted += chunk.length;
        lineFeeds += Number(chunk.at(-1) === 10);
      }
      assert.equal(emitted, recordBytes);
      assert.equal(lineFeeds, 1);
      assert.ok(memory.peakBytes() >= 512 * 1024);
      assert.ok(memory.peakBytes() <= 4 * MIB);
      const [directory] = await readdir(root);
      assert.deepEqual(await readdir(join(root, directory)), []);
    } finally {
      await scratch.dispose();
    }
    assert.deepEqual(await readdir(root), []);
  });
});

test("scratch persists ciphertext and cancellation removes the unfinished record", async () => {
  await withRoot(async (root) => {
    const scratch = await createTranscriptRedactionScratch(root);
    const memory = createTranscriptWorkingMemory();
    const abort = new AbortController();
    const entered = deferred();
    const resume = deferred();
    const plain = Buffer.alloc(TRANSCRIPT_STREAM_CHUNK_BYTES, "p");
    async function* input() {
      yield plain;
      yield plain;
      entered.resolve();
      await resume.promise;
      yield Buffer.from("\n");
    }
    const reading = collect(input(), {
      memory,
      signal: abort.signal,
      openScratch: scratch.openFile,
    });
    try {
      await entered.promise;
      const [directory] = await readdir(root);
      const [name] = await readdir(join(root, directory));
      const ciphertext = await readFile(join(root, directory, name));
      assert.ok(ciphertext.length >= plain.length);
      assert.equal(ciphertext.includes(plain.subarray(0, 128)), false);
      const reason = new Error("test cancellation");
      abort.abort(reason);
      resume.resolve();
      await assert.rejects(reading, reason);
      assert.deepEqual(await readdir(join(root, directory)), []);
    } finally {
      resume.resolve();
      await reading.catch(() => undefined);
      await scratch.dispose();
    }
    assert.deepEqual(await readdir(root), []);
  });
});

test("a failed scratch replay emits no data, releases files and lets a concurrent short record finish", async () => {
  await withRoot(async (root) => {
    const scratch = await createTranscriptRedactionScratch(root);
    const memory = createTranscriptWorkingMemory();
    const entered = deferred();
    const release = deferred();
    const source = Buffer.alloc(2 * TRANSCRIPT_STREAM_CHUNK_BYTES, "x");
    source[source.length - 1] = 10;
    let emitted = 0;
    const options = {
      memory,
      async openScratch() {
        const file = await scratch.openFile();
        return {
          append: (bytes: Uint8Array) => file.append(bytes),
          async read() {
            entered.resolve();
            await release.promise;
            throw new Error("Injected scratch failure");
          },
          dispose: () => file.dispose(),
        };
      },
    } satisfies TranscriptStreamingOptions;
    const longRead = (async () => {
      for await (const chunk of redactJsonlTranscriptByteChunks(
        [source],
        options
      )) {
        emitted += chunk.length;
      }
    })();
    try {
      await entered.promise;
      const short = '{"message":"ordinary"}\n';
      assert.equal(await collect([Buffer.from(short)], options), short);
      assert.equal(emitted, 0);
      release.resolve();
      await assert.rejects(longRead, { message: "Injected scratch failure" });
      const [directory] = await readdir(root);
      assert.deepEqual(await readdir(join(root, directory)), []);
    } finally {
      release.resolve();
      await longRead.catch(() => undefined);
      await scratch.dispose();
    }
    assert.deepEqual(await readdir(root), []);
  });
});

test("startup sweep keeps an active arena and removes an abandoned one", async () => {
  await withRoot(async (root) => {
    const active = await createTranscriptRedactionScratch(root);
    try {
      const [activeName] = await readdir(root);
      await mkdir(join(root, "closedloop-transcript-redaction-2-abc123"));
      await mkdir(join(root, "unrelated"));
      await sweepTranscriptRedactionScratch(root, (pid) => pid === process.pid);
      assert.deepEqual(
        (await readdir(root)).sort(),
        [activeName, "unrelated"].sort()
      );
    } finally {
      await active.dispose();
    }
  });
});

test("encrypted replay matches the whole-string redactor for long ambiguous captures", {
  timeout: 120_000,
}, async () => {
  await withRoot(async (root) => {
    const memory = createTranscriptWorkingMemory();
    const scratch = await createTranscriptRedactionScratch(root, memory);
    try {
      const token = "Aa0BCdefghijklmnopqrstuvwxyz01234567";
      const span = "a".repeat(TRANSCRIPT_STREAM_CHUNK_BYTES + 7);
      const line = [
        `https://${span}:${token}@example.org`,
        `Authorization:${" ".repeat(8193)}Bearer ${token}`,
        ` ${span} ñ😀 `,
        `Bearer ${token} re_${token} github_pat_${token}_99`,
        "-----BEGIN RSA PRIVATE KEY-----",
        ` ${span} -----END RSA PRIVATE KEY-----\r\n`,
      ].join(" ");
      const source = Buffer.from(line);
      function* input() {
        for (let start = 0; start < source.length; start += 8191) {
          yield source.subarray(start, start + 8191);
        }
      }
      assert.equal(
        await collect(input(), { memory, openScratch: scratch.openFile }),
        redactSecrets(line)
      );
    } finally {
      await scratch.dispose();
    }
  });
});

async function collect(
  chunks: Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
  options: TranscriptStreamingOptions & { memory: TranscriptBufferAccount }
): Promise<string> {
  const output: Uint8Array[] = [];
  for await (const chunk of redactJsonlTranscriptByteChunks(chunks, options)) {
    output.push(chunk);
  }
  return Buffer.concat(output).toString("utf8");
}

async function withRoot(run: (path: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), SCRATCH_ROOT_PREFIX));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("splits each canonical rule fixture at every byte boundary", {
  timeout: 120_000,
}, async () => {
  await withRoot(async (root) => {
    const body = "aBcDeF0123456789AbCdEf0123456789ABcd";
    const fixtures = {
      pemPrivateKeyBlock:
        "-----BEGIN PRIVATE KEY-----material-----END PRIVATE KEY-----",
      urlUserinfoCredential: "https://name:password@example.test/path",
      stripeKey: `sk_live_${body}`,
      stripeWebhookSecret: `whsec_${body}`,
      githubToken: `ghp_${body}`,
      githubFineGrainedPat: `github_pat_${body}`,
      awsAccessKeyId: "AKIAIOSFODNN7EXAMPLE",
      googleApiKey: "AIzaSyD1234567890abcdefghijklmnopqrstuv",
      slackToken: `xoxb-${body}`,
      huggingFaceToken: `hf_${body}`,
      groqKey: `gsk_${body}`,
      sendGridKey: `SG.${body}.${body}`,
      databricksToken: `dapi${"abc01234".repeat(4)}`,
      figmaToken: `figd_${body}`,
      linearApiKey: `lin_api_${body}`,
      googleAccessToken: `ya29.${body}`,
      googleRefreshToken: `1//${body}`,
      gitlabPat: `glpat-${body}`,
      npmToken: `npm_${body}`,
      resendKey: `re_${body}`,
      anthropicKey: `sk-ant-${body}`,
      openaiKey: `sk-proj-${body}`,
      openaiLegacyKey: `sk-${body}`,
      authorizationHeader: `Authorization: Bearer ${body}`,
      bearerToken: `Bearer ${body}`,
      jwt: `eyJ${body}.${body}`,
    };
    const prefix = "z".repeat(TRANSCRIPT_STREAM_CHUNK_BYTES + 1);
    const frozenMainOutput = {
      pemPrivateKeyBlock: "[REDACTED:pem_private_key]",
      urlUserinfoCredential:
        "https://[REDACTED:url_credentials]@example.test/path",
      stripeKey: "[REDACTED:sk_live]",
      stripeWebhookSecret: "[REDACTED:whsec]",
      githubToken: "[REDACTED:ghp]",
      githubFineGrainedPat: "[REDACTED:github_pat]",
      awsAccessKeyId: "[REDACTED:aws_akia]",
      googleApiKey: "[REDACTED:google_api_key]",
      slackToken: "[REDACTED:slack_token]",
      huggingFaceToken: "[REDACTED:huggingface]",
      groqKey: "[REDACTED:groq]",
      sendGridKey: "[REDACTED:sendgrid]",
      databricksToken: "[REDACTED:databricks]",
      figmaToken: "[REDACTED:figma]",
      linearApiKey: "[REDACTED:linear]",
      googleAccessToken: "[REDACTED:google_oauth_token]",
      googleRefreshToken: "[REDACTED:google_refresh_token]",
      gitlabPat: "[REDACTED:gitlab_pat]",
      npmToken: "[REDACTED:npm]",
      resendKey: "[REDACTED:resend]",
      anthropicKey: "[REDACTED:sk-ant]",
      openaiKey: "[REDACTED:sk-openai]",
      openaiLegacyKey: "[REDACTED:sk]",
      authorizationHeader: "Authorization: Bearer [REDACTED:authorization]",
      bearerToken: "Bearer [REDACTED:bearer]",
      jwt: "[REDACTED:jwt]",
    };
    const cases = SECRET_PATTERN_LABELS.map((label) => fixtures[label]);
    const fragments = ` ñ😀 ${cases.join("   ")}\n`;
    function* input() {
      yield Buffer.from(prefix);
      const bytes = Buffer.from(fragments);
      for (let start = 0; start < bytes.length; start++) {
        yield bytes.subarray(start, start + 1);
      }
    }
    const memory = createTranscriptWorkingMemory();
    const scratch = await createTranscriptRedactionScratch(root, memory);
    try {
      for (const label of SECRET_PATTERN_LABELS) {
        assert.equal(redactSecrets(fixtures[label]), frozenMainOutput[label]);
      }
      const expected = SECRET_PATTERN_LABELS.map(
        (label) => frozenMainOutput[label]
      );
      assert.equal(
        await collect(input(), { memory, openScratch: scratch.openFile }),
        `${prefix} ñ😀 ${expected.join("   ")}\n`
      );
    } finally {
      await scratch.dispose();
    }
  });
});
