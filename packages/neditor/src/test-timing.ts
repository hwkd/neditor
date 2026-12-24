/**
 * Growth tests: is this work linear in its input?
 *
 * Timed as a ratio between two sizes rather than against a budget: a budget is
 * a statement about the machine, and the absolute version of such a test
 * failed on an unmodified tree while passing on code that was still quadratic.
 * Test-only; nothing in the package imports it.
 */

/**
 * How much longer sixteen times the input may take: about 16x for linear work,
 * about 256x for quadratic. The line is drawn wide between them, because
 * allocation makes honest linear work come out at 30x or so at these sizes.
 */
export const LINEAR = 90;

/**
 * Milliseconds of CPU time this thread has run: `process.threadCpuUsage()`
 * where Node has it (22.19, 23.9 and later; CI resolves `engines` to the
 * newest cached Node), else the wall clock. The wall clock counts the time the
 * process was descheduled, and on a loaded machine that is most of it: a
 * linear reader measured 240x on the wall clock where its CPU time grew 28x,
 * and a busy machine failed ten linear tests in one run.
 */
export const now: () => number = (() => {
  const usage = (
    globalThis as { process?: { threadCpuUsage?: () => { user: number; system: number } } }
  ).process?.threadCpuUsage;

  if (typeof usage !== 'function') {
    return () => performance.now();
  }

  return () => {
    const { user, system } = usage.call(process);

    return (user + system) / 1000;
  };
})();

/**
 * How long a sample lasts, at the least. Linux brings a thread's CPU time up
 * to date only at the scheduler's tick, so it reads in steps of a millisecond
 * or more, and what is timed has to outlast several.
 */
const SAMPLE_MS = 40;

/**
 * How long `ratioOf` measures, on the wall clock, before settling for its best
 * reading: the largest inputs take seconds a call on a loaded machine, and
 * more rounds ran the test into its timeout on code that was linear all along.
 */
const BUDGET_MS = 20_000;

/**
 * Milliseconds one call of `work` takes ({@link now}), best of three samples.
 * Each sample runs until the clock says it was long enough, in batches that
 * double, so none reads as zero. A repeat count settled once and reused did:
 * one late step made the first sample look long, the next, as short, read 0,
 * and a linear reader grew by Infinity on CI.
 */
export function perCall(work: () => void): number {
  let best = Infinity;

  for (let sample = 0; sample < 3; sample += 1) {
    const began = now();
    let calls = 0;
    let took = 0;

    while (took < SAMPLE_MS) {
      for (let batch = Math.max(1, calls); batch > 0; batch -= 1) {
        work();
        calls += 1;
      }

      took = now() - began;
    }

    best = Math.min(best, took / calls);
  }

  return best;
}

/**
 * One call of `slow` over one call of `fast`. A collection of one side's
 * garbage landing in the other's sample only ever adds time, so each side
 * keeps the fastest it was ever measured at, and the ratio is of those. The
 * lowest *ratio* is no honest reading: a slow sample on the fast side makes it
 * low, and a writer made quadratic by an `indexOf` per run, over 110x when
 * measured this way, read 46-76x and passed. At most four rounds -- one when
 * under half the `limit` -- and no more once twenty seconds have gone, when
 * the best reading so far is the answer.
 */
export function ratioOf(slow: () => () => void, fast: () => () => void, limit: number): number {
  let slowest = Infinity;
  let fastest = Infinity;
  const began = performance.now();

  // Unmeasured: the first calls run before the engine has compiled the work,
  // and a cold small sample made a quadratic writer read as linear.
  perCall(fast());

  for (let round = 0; round < 4; round += 1) {
    fastest = Math.min(fastest, perCall(fast()));
    slowest = Math.min(slowest, perCall(slow()));

    if (
      slowest / fastest < (round === 0 ? limit / 2 : limit) ||
      performance.now() - began > BUDGET_MS
    ) {
      break;
    }
  }

  return slowest / fastest;
}

/**
 * The ratio of one call at `size * 16` to one at `size`, where `prepare(size)`
 * sets the input up and returns the work to time; quadratic work is about
 * 256x. Cheap quadratic work only shows at sizes where its square outweighs
 * the linear part: size a test so a large call takes a few hundred
 * milliseconds.
 */
export function growthOf(
  prepare: (size: number) => () => void,
  size: number,
  limit = LINEAR,
): number {
  return ratioOf(
    () => prepare(size * 16),
    () => prepare(size),
    limit,
  );
}

/** {@link growthOf} for work that sets up its own input. */
export function growth(work: (size: number) => void, size: number, limit = LINEAR): number {
  return growthOf((n) => () => work(n), size, limit);
}
