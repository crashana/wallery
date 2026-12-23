/** Sends one version at a time, and always ends with the latest. */
export function createSaver<T>(first: T, send: (version: T) => Promise<unknown>, onSaved: (version: T) => void): (version: T) => Promise<void> {
  let latest = first;
  let saved = first;
  let running: Promise<void> | null = null;

  const run = async () => {
    while (saved !== latest) {
      const next = latest;
      await send(next);
      saved = next;
      onSaved(next);
    }
  };

  return (version) => {
    latest = version;
    // Cleared with finally() rather than inside run(): with nothing to send, run() is over before its promise is assigned here.
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  };
}
