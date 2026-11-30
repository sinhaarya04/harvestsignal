/** Keep the visible acquisition until every replacement tile has loaded. */
export async function commitImagerySwap(
  loads: Promise<unknown>[], signal: AbortSignal,
  commit: () => void, discard: () => void,
): Promise<boolean> {
  let abort: (() => void) | undefined;
  const loaded = Promise.all(loads);
  // Attach a handler even when a caller cancels before entering the race.
  void loaded.catch(() => {});
  try {
    if (signal.aborted) return false;
    await Promise.race([
      loaded,
      new Promise<never>((_, reject) => {
        abort = () => reject(new Error('Imagery load cancelled'));
        signal.addEventListener('abort', abort, { once: true });
      }),
    ]);
    if (signal.aborted) return false;
    commit();
    return true;
  } catch {
    return false;
  } finally {
    if (abort) signal.removeEventListener('abort', abort);
    discard();
  }
}
