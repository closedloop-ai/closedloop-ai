export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += CHAR_CODE_SLICE) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, offset + CHAR_CODE_SLICE)
    );
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

const CHAR_CODE_SLICE = 0x80_00;
