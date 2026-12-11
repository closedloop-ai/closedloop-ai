export const CloudControlIpcChannel = {
  GetCloudConnectionEnabled: "desktop:get-cloud-connection-enabled",
  SetCloudConnectionEnabled: "desktop:set-cloud-connection-enabled",
} as const;

export type CloudControlIpcChannel =
  (typeof CloudControlIpcChannel)[keyof typeof CloudControlIpcChannel];
