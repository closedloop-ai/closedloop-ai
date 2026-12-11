import { createHash } from "node:crypto";
import { Crc64Nvme } from "@aws-sdk/crc64-nvme";

export type TranscriptObjectChecksums = {
  readonly sha256Hex: string;
  readonly crc64NvmeBase64: string;
  readonly byteLength: number;
};

export async function transcriptObjectChecksums(
  bytes: Uint8Array
): Promise<TranscriptObjectChecksums> {
  const crc = new Crc64Nvme();
  crc.update(bytes);
  return {
    sha256Hex: createHash("sha256").update(bytes).digest("hex"),
    crc64NvmeBase64: Buffer.from(await crc.digest()).toString("base64"),
    byteLength: bytes.byteLength,
  };
}
