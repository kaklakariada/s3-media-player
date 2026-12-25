import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioPlayer } from './player';
import { PlayerBar } from './player-bar';
import { FakeS3Browser } from './test/fakes';

describe('PlayerBar notice', () => {
    let bar: PlayerBar;
    const notice = () => bar.element.querySelector('.restore-notice') as HTMLElement;
    const visible = () => notice().classList.contains('visible');

    beforeEach(() => {
        bar = new PlayerBar(new AudioPlayer(new FakeS3Browser().asS3Browser()), { onPrevious: () => {}, onNext: () => {}, onVolumeChange: () => {} });
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    afterEach(() => vi.useRealTimers());

    it('shows a message for a few seconds', () => {
        bar.showNotice('Hello');

        expect(notice().textContent).toBe('Hello');
        expect(visible()).toBe(true);
        vi.advanceTimersByTime(3400);
        expect(visible()).toBe(true);
        vi.advanceTimersByTime(200);
        expect(visible()).toBe(false);
    });

    it('shows a newer message for the full time, and is not hidden by the timer of the older one', () => {
        bar.showNotice('First');
        vi.advanceTimersByTime(3000);

        bar.showNotice('Second');
        vi.advanceTimersByTime(3000);

        expect(notice().textContent).toBe('Second');
        expect(visible()).toBe(true);
        vi.advanceTimersByTime(600);
        expect(visible()).toBe(false);
    });
});
