export const LEAKY_IPC_CHANNEL = "desktop:iss-7599-private-channel";

export const IPC_WRAPPER_PHRASE = "invoking remote method";

export function ipcWrappedError(underlying: string): Error {
  return new Error(
    `Error invoking remote method '${LEAKY_IPC_CHANNEL}': Error: ${underlying}`
  );
}
