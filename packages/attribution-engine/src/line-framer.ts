import { StringDecoder } from "node:string_decoder";

export class LineFramer {
  private readonly decoder = new StringDecoder("utf8");
  private readonly pieces: string[] = [];

  *append(chunk: Uint8Array): Generator<string> {
    const fragments = this.decoder
      .write(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength))
      .split("\n");
    if (fragments.length === 1) {
      this.pieces.push(fragments[0] ?? "");
      return;
    }
    yield this.pieces.join("") + (fragments[0] ?? "");
    this.pieces.length = 0;
    for (const line of fragments.slice(1, -1)) {
      yield line;
    }
    this.pieces.push(fragments.at(-1) ?? "");
  }

  flush(): string {
    const tail = this.pieces.join("") + this.decoder.end();
    this.pieces.length = 0;
    return tail;
  }
}
