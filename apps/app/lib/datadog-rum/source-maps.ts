export type BrowserSourceMapEnv = {
  readonly DD_SOURCEMAP_UPLOAD?: string | undefined;
  readonly VERCEL?: string | undefined;
  readonly [key: string]: string | undefined;
};

export const DD_SOURCEMAP_UPLOAD_FLAG = "DD_SOURCEMAP_UPLOAD";

export function shouldEmitBrowserSourceMaps(env: BrowserSourceMapEnv): boolean {
  if (env.VERCEL) {
    return false;
  }
  return env[DD_SOURCEMAP_UPLOAD_FLAG] === "true";
}
