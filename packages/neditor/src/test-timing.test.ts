import { afterEach, describe, expect, test, vi } from 'vitest';

/**
 * Linux brings a thread's CPU time up to date only at the scheduler's tick, so
 * a short sample can read as nothing: `growthOf` answered Infinity for a
 * linear reader on CI. Here the clock is simulated, in steps, and the work
 * takes exactly the time it says. Skipped where Node has no such clock and
 * the helper reads the wall clock (`now`).
 */
describe.skipIf(typeof process.threadCpuUsage !== 'function')(
  'growthOf on a clock that moves in steps',
  () => {
    afterEach(() => {
      vi.restoreAllMocks();
      vi.resetModules();
    });

    /** `growthOf` where a call at `size` costs `cost(size)` ms and the clock steps by `step`. */
    async function measured(cost: (size: number) => number, step: number, offset: number) {
      let ran = offset;

      vi.spyOn(process, 'threadCpuUsage').mockImplementation(() => ({
        user: Math.floor(ran / step) * step * 1000,
        system: 0,
      }));
      vi.resetModules();

      const { growthOf } = await import('./test-timing.ts');

      return growthOf(
        (size) => () => {
          ran += cost(size);
        },
        1,
      );
    }

    test.each([1, 4, 10])('steps of %d ms', async (step) => {
      for (const each of [0.01, 0.3, 1.1, 2.7, 3.9, 7]) {
        for (const offset of [0, step / 3, step * 0.95]) {
          const linear = await measured((size) => size * each, step, offset);
          const quadratic = await measured((size) => size * size * each, step, offset);

          expect(linear).toBeGreaterThan(5);
          expect(linear).toBeLessThan(45);
          expect(quadratic).toBeGreaterThan(90);
          expect(quadratic).toBeLessThan(Infinity);
        }
      }
    });
  },
);
