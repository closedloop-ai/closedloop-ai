type UpToDateNoticeDeps = {
  getVersion: () => string;
  showMessageBox: (options: UpToDateNoticeOptions) => Promise<unknown>;
};

type UpToDateNoticeOptions = {
  message: string;
  detail: string;
  buttons: string[];
};

export function showUpToDateNotice(deps: UpToDateNoticeDeps): Promise<unknown> {
  return deps.showMessageBox({
    message: "You're up to date",
    detail: `Closedloop ${deps.getVersion()} is the latest version.`,
    buttons: ["OK"],
  });
}
