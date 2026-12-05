import { afterEach, describe, expect, it } from 'vitest';
import { App, fmtTime } from './app';
import { AudioPlayer } from './player';
import { FakeAuthService, FakeS3Browser } from './test/fakes';

describe('fmtTime', () => {
    it('formats invalid values as 0:00', () => {
        expect(fmtTime(Number.NaN)).toBe('0:00');
        expect(fmtTime(-1)).toBe('0:00');
    });

    it('formats values under one hour as m:ss', () => {
        expect(fmtTime(0)).toBe('0:00');
        expect(fmtTime(65)).toBe('1:05');
        expect(fmtTime(3599)).toBe('59:59');
    });

    it('formats values over one hour as h:mm:ss', () => {
        expect(fmtTime(3600)).toBe('1:00:00');
        expect(fmtTime(3665)).toBe('1:01:05');
        expect(fmtTime(7322)).toBe('2:02:02');
    });
});

describe('App', () => {
    afterEach(() => {
        document.body.replaceChildren();
        localStorage.clear();
    });

    function mountApp(auth: FakeAuthService, s3: FakeS3Browser): HTMLElement {
        const root = document.body.appendChild(document.createElement('div'));
        new App(auth.asAuthService(), s3.asS3Browser(), new AudioPlayer(s3.asS3Browser())).mount(root);
        return root;
    }

    it('shows the login form without a session', async () => {
        const root = mountApp(new FakeAuthService(), new FakeS3Browser());

        await expect.poll(() => root.querySelector('#login-form')).not.toBeNull();
    });

    it('lists the bucket root with a session', async () => {
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        const s3 = new FakeS3Browser();
        s3.folders.set('', [{ key: 'album/', name: 'album', isFolder: true }]);

        const root = mountApp(auth, s3);

        await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('album');
    });
});
