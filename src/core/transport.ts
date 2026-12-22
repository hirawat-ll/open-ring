/** Anything that can carry a ring's messages: Web Bluetooth in the browser, a script in tests. */
export interface Transport {
  write(frame: Uint8Array<ArrayBuffer>): Promise<void>;
  onData(listener: (value: Uint8Array) => void): void;
  onClose(listener: () => void): void;
  close(): void;
}

/** An error whose message can be shown to the person using the app. */
export class RingError extends Error {
  override name = 'RingError';
}

/** Refuses every write that `isReadOnly` does not recognise. Ring code only ever gets a guarded transport. */
export function guard(transport: Transport, isReadOnly: (frame: Uint8Array) => boolean): Transport {
  return {
    // Throws at once, so a blocked message is never logged as sent.
    write: (frame) => {
      if (!isReadOnly(frame)) throw new Error("Blocked a message that is not on this ring's read-only list.");
      return transport.write(frame);
    },
    onData: (listener) => transport.onData(listener),
    onClose: (listener) => transport.onClose(listener),
    close: () => transport.close(),
  };
}
