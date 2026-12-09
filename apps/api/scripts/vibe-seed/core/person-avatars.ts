import { existsSync, readFileSync } from "node:fs";

const AVATAR_DIRECTORY = new URL("./avatars/", import.meta.url);

export function vibeSeedAvatar(handle: string): string | null {
  const file = new URL(`${handle}.webp`, AVATAR_DIRECTORY);
  if (!(VIBE_SEED_AVATAR_HANDLE.test(handle) && existsSync(file))) {
    return null;
  }
  return `data:image/webp;base64,${readFileSync(file).toString("base64")}`;
}

const VIBE_SEED_AVATAR_HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
