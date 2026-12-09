export type ClientEventPropertyValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | string[];

export type ClientEventProperties = Record<string, ClientEventPropertyValue>;

export type ClientEventSink = (
  event: string,
  properties: ClientEventProperties
) => void;

let clientEventSink: ClientEventSink | undefined;

export function setClientEventSink(sink: ClientEventSink | undefined): void {
  clientEventSink = sink;
}

export function captureClientEvent(
  event: string,
  properties: ClientEventProperties
): void {
  clientEventSink?.(event, properties);
}
