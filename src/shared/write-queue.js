/**
 * Runs async tasks one at a time, in the order they were added, so that
 * concurrent read-modify-write updates of one storage key cannot overwrite each
 * other's result.
 */
export function createWriteQueue() {
  let tail = Promise.resolve();
  return {
    /** Run a task after the ones already added; resolves with its result. */
    run(task) {
      const result = tail.then(task);
      tail = result.catch(() => {});
      return result;
    },
    /** Resolves once every task added so far has finished, failed ones included. */
    settled: () => tail,
  };
}
