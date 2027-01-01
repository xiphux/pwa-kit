/** The parts of ServiceWorker and Client used here. */
interface Target {
  postMessage(message: unknown, transfer: Transferable[]): void;
}

/** Post a message with a port and take the answer: undefined if none comes in time. */
export function ask(
  target: Target,
  message: unknown,
  timeoutMs: number,
): Promise<unknown> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const finish = (answer: unknown) => {
      clearTimeout(timer);
      port1.close();
      resolve(answer);
    };
    const timer = setTimeout(finish, timeoutMs, undefined);
    port1.onmessage = (event: MessageEvent<unknown>) => finish(event.data);
    try {
      target.postMessage(message, [port2]);
    } catch {
      finish(undefined);
    }
  });
}
