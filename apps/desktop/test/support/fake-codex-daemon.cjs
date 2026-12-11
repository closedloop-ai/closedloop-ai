#!/usr/bin/env node
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");

const KEY_HEADER = /Sec-WebSocket-Key: (.+)/i;
const script = JSON.parse(process.env.FAKE_CODEX_SCRIPT || "{}");
let buffer = Buffer.alloc(0);
let open = false;

function log(entry) {
  if (process.env.FAKE_CODEX_LOG) {
    fs.appendFileSync(process.env.FAKE_CODEX_LOG, `${JSON.stringify(entry)}\n`);
  }
}

function frame(text) {
  const body = Buffer.from(text);
  const header =
    body.length < 126
      ? Buffer.from([0x81, body.length])
      : Buffer.from([
          0x81,
          126,
          Math.floor(body.length / 256),
          body.length % 256,
        ]);
  return Buffer.concat([header, body]);
}

function upgrade() {
  const end = buffer.indexOf("\r\n\r\n");
  if (end < 0) {
    return false;
  }
  const head = buffer.subarray(0, end).toString();
  buffer = buffer.subarray(end + 4);
  log({ upgrade: head.split("\r\n")[0] });
  if (script.refuseUpgrade) {
    process.stdout.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    return false;
  }
  const key = KEY_HEADER.exec(head)[1].trim();
  const accept = crypto
    .createHash("sha1")
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  process.stdout.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  return true;
}

function takeFrame() {
  if (buffer.length < 2) {
    return null;
  }
  let length = buffer[1] % 0x80;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < 4) {
      return null;
    }
    length = buffer.readUInt16BE(2);
    offset = 4;
  }
  if (buffer.length < offset + 4 + length) {
    return null;
  }
  const mask = buffer.subarray(offset, offset + 4);
  const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length));
  for (let index = 0; index < payload.length; index += 1) {
    // biome-ignore lint/suspicious/noBitwiseOperators: WebSocket unmasking is a byte-wise XOR
    payload[index] ^= mask[index % 4];
  }
  const opcode = buffer[0] % 0x10;
  buffer = buffer.subarray(offset + 4 + length);
  return { opcode, payload };
}

function answer(message) {
  log({
    method: message.method,
    params: message.params,
    hasId: "id" in message,
  });
  if (!("id" in message)) {
    return;
  }
  const scripted = script[message.method];
  if (scripted?.silent) {
    return;
  }
  const reply = scripted?.error
    ? { id: message.id, error: scripted.error }
    : { id: message.id, result: scripted ?? {} };
  process.stdout.write(frame(JSON.stringify(reply)));
}

log({ argv: process.argv.slice(2) });
if (script.exitAtOnce) {
  process.exit(3);
}
process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  open ||= upgrade();
  if (!open) {
    return;
  }
  for (let next = takeFrame(); next; next = takeFrame()) {
    if (next.opcode === 0x8) {
      process.exit(0);
    }
    if (next.opcode === 0x1) {
      answer(JSON.parse(next.payload.toString()));
    }
  }
});
