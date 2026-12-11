"use client";

import { useEffect, useState } from "react";
import {
  UPLOADS_STATE,
  UploadsPauseControl,
  type UploadsState,
} from "./uploads-pause-control";

export type UploadsPauseControlFixtureHostProps = {
  state: UploadsState;
  heading: string;
  uploadingSummary: string;
  pausedSummary: string;
  pauseLabel: string;
  resumeLabel: string;
  pausedLabel: string;
  finishingUploadDetail?: string;
  onPause: () => void;
  onResume: () => void;
};

export function UploadsPauseControlFixtureHost({
  state: initialState,
  heading,
  uploadingSummary,
  pausedSummary,
  pauseLabel,
  resumeLabel,
  pausedLabel,
  finishingUploadDetail,
  onPause,
  onResume,
}: UploadsPauseControlFixtureHostProps) {
  const [state, setState] = useState(initialState);
  useEffect(() => setState(initialState), [initialState]);

  return state === UPLOADS_STATE.PAUSED ? (
    <UploadsPauseControl
      finishingUploadDetail={finishingUploadDetail}
      heading={heading}
      onResume={() => {
        onResume();
        setState(UPLOADS_STATE.UPLOADING);
      }}
      pausedLabel={pausedLabel}
      resumeLabel={resumeLabel}
      state={state}
      summary={pausedSummary}
    />
  ) : (
    <UploadsPauseControl
      heading={heading}
      onPause={() => {
        onPause();
        setState(UPLOADS_STATE.PAUSED);
      }}
      pauseLabel={pauseLabel}
      state={state}
      summary={uploadingSummary}
    />
  );
}
