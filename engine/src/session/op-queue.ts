// The session's queue (manager.ts): its operations run one at a time, in the order called (Greptile, PR #23: parallel
// steps could share a pass number) [handle: tests\session-step.test.ts "runs steps sent at the same time one after the
// other, each with its own pass number"].

export class OpQueue {
  /** The end of the queue. */
  private tail: Promise<unknown> = Promise.resolve();
  /** Operations running now (0 or 1). */
  private running = 0;
  private readonly after: (error: unknown) => void;

  /** `after`: called once each operation is over, with what it threw or undefined. */
  constructor(after: (error: unknown) => void) {
    this.after = after;
  }

  busy(): boolean {
    return this.running > 0;
  }

  run<T>(fn: () => Promise<T>): Promise<T> {
    const task = async (): Promise<T> => {
      this.running++;
      let error: unknown = undefined;
      try {
        return await fn();
      } catch (err) {
        error = err;
        throw err;
      } finally {
        this.running--;
        this.after(error);
      }
    };
    const run = this.tail.then(task, task);
    this.tail = run.catch(() => undefined);
    return run;
  }
}
