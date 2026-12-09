const drop = (..._args: readonly unknown[]): void => undefined;

export const log = {
  debug: drop,
  info: drop,
  warn: drop,
  error: drop,
  flush: (): Promise<void> => Promise.resolve(),
};
