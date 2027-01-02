/**
 * Pinned test clock for suites whose fixtures assume a particular "current
 * year". The clock starts at `TEST_NOW` and keeps advancing, so timeouts and
 * expiry logic behave normally.
 */
import { afterAll } from 'bun:test';

/** Mid-year, so no time zone can move it into another year. */
export const TEST_NOW = '2026-06-15T12:00:00.000Z';

/**
 * Pin `Date` for the calling test file; restored after its last test. It
 * applies immediately, so call it before any module-level `new Date()`.
 */
export function useTestClock() {
  const RealDate = globalThis.Date;
  const offset = RealDate.parse(TEST_NOW) - RealDate.now();
  const now = () => RealDate.now() + offset;

  function TestDate(...args) {
    if (!new.target) return new RealDate(now()).toString();
    return args.length === 0 ? new RealDate(now()) : new RealDate(...args);
  }
  TestDate.now = now;
  TestDate.parse = RealDate.parse;
  TestDate.UTC = RealDate.UTC;
  TestDate.prototype = RealDate.prototype;
  globalThis.Date = TestDate;

  afterAll(() => {
    globalThis.Date = RealDate;
  });
}
