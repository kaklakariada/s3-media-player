/** Keeps the log messages of the app out of the test output, see log.ts. Tests can read them with loggedLines(). */
import { beforeEach, vi } from 'vitest';

beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
