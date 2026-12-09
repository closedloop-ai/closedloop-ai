export type DesktopReplayRecordingReport = {
  signedIn: boolean;
  authGeneration?: number;
};

export type DesktopSessionReplayBridge = {
  reportDesktopReplayRecording?: (
    recording: DesktopReplayRecordingReport
  ) => Promise<unknown>;
};
