import { vi } from 'vitest';

/** All messages that the app has logged with log.ts in the running test, see setup.ts. */
export function loggedLines(): string[] {
    return [...vi.mocked(console.log).mock.calls, ...vi.mocked(console.warn).mock.calls].map((args) => args.join(' '));
}
