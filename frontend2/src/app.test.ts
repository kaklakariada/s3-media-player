import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { App } from './app';
import { fmtTime } from './dom';
import { SessionExpiredError } from './auth';
import { AudioPlayer } from './player';
import config from './config';
import { AUDIO_URL, FakeAuthService, FakeS3Browser, fileItem, folderItem } from './test/fakes';
import { THEME_STORAGE_KEY } from './theme';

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
    const players: AudioPlayer[] = [];

    afterEach(() => {
        // A player that keeps running would save its state into the next test. The events that
        // stop() causes arrive later, so the app must not hear them either.
        players.splice(0).forEach((player) => {
            player.onStateChange = null;
            player.onTimeUpdate = null;
            player.stop();
        });
        document.body.replaceChildren();
        localStorage.clear();
        delete document.documentElement.dataset.theme;
        vi.restoreAllMocks();
    });

    let lastPlayer: AudioPlayer;
    const rowButton = (li: Element) => li.querySelector('button') as HTMLButtonElement;

    function mountApp(auth: FakeAuthService, s3: FakeS3Browser): HTMLElement {
        const root = document.body.appendChild(document.createElement('div'));
        lastPlayer = new AudioPlayer(s3.asS3Browser());
        players.push(lastPlayer);
        new App(auth.asAuthService(), s3.asS3Browser(), lastPlayer).mount(root);
        return root;
    }

    it('shows the login form without a session', async () => {
        const root = mountApp(new FakeAuthService(), new FakeS3Browser());

        await expect.poll(() => root.querySelector('#login-form')).not.toBeNull();
    });

    it('switches and stores the selected theme', async () => {
        localStorage.setItem(THEME_STORAGE_KEY, 'dark');
        const root = mountApp(new FakeAuthService(), new FakeS3Browser());
        await expect.poll(() => root.querySelector('#login-form')).not.toBeNull();

        const toggle = root.querySelector('.theme-toggle') as HTMLButtonElement;
        expect(document.documentElement.dataset.theme).toBe('dark');
        expect(toggle.textContent).toBe('Light');

        toggle.click();

        expect(document.documentElement.dataset.theme).toBe('light');
        expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
        expect(toggle.textContent).toBe('Dark');
    });

    it('shows a loading message while restoring the session', async () => {
        const auth = new FakeAuthService();
        let finish!: () => void;
        auth.restoreSession = () => new Promise<void>((resolve) => { finish = resolve; });
        const root = mountApp(auth, new FakeS3Browser());

        expect(root.querySelector('.status')?.textContent).toBe('Loading…');
        finish();
        await expect.poll(() => root.querySelector('.file-list')).not.toBeNull();
    });

    it('offers a retry instead of the login form when the session cannot be checked', async () => {
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        let offline = true;
        auth.restoreSession = () => offline ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve();
        const s3 = new FakeS3Browser();
        s3.folders.set('', [folderItem('album/')]);
        const root = mountApp(auth, s3);
        await expect.poll(() => root.querySelector('.listing-error .error')?.textContent).toBe('Cannot check your session: Failed to fetch');
        expect(root.querySelector('#login-form')).toBeNull();

        offline = false;
        (root.querySelector('.retry-btn') as HTMLButtonElement).click();

        await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('album');
    });

    it('lets the user sign in again when the session cannot be checked', async () => {
        const auth = new FakeAuthService();
        auth.restoreSession = () => Promise.reject(new Error('Service unavailable'));
        const root = mountApp(auth, new FakeS3Browser());
        await expect.poll(() => root.querySelector('.listing-error')).not.toBeNull();

        (root.querySelector('.link-btn') as HTMLButtonElement).click();

        expect(root.querySelector('#login-form')).not.toBeNull();
    });

    it('shows the login form when there is no session to restore', async () => {
        const auth = new FakeAuthService();
        auth.restoreSession = () => Promise.reject(new SessionExpiredError());
        const root = mountApp(auth, new FakeS3Browser());

        await expect.poll(() => root.querySelector('#login-form')).not.toBeNull();

        expect(root.querySelector('.listing-error')).toBeNull();
    });

    it('puts a class on the current folder in the breadcrumb only', async () => {
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        const s3 = new FakeS3Browser();
        s3.folders.set('', [folderItem('album/')]);
        const root = mountApp(auth, s3);
        await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('album');
        rowButton(root.querySelector('.file-list li')!).click();
        await expect.poll(() => root.querySelectorAll('.breadcrumb a').length).toBe(2);

        const [bucket, album] = root.querySelectorAll('.breadcrumb a');

        expect(bucket.hasAttribute('class')).toBe(false);
        expect(album.getAttribute('class')).toBe('current');
    });

    it('asks phones not to capitalise or correct the username', async () => {
        const root = mountApp(new FakeAuthService(), new FakeS3Browser());
        await expect.poll(() => root.querySelector('#login-form')).not.toBeNull();

        const user = root.querySelector('input[name=username]') as HTMLInputElement;

        expect(user.getAttribute('autocapitalize')).toBe('none');
        expect(user.getAttribute('autocorrect')).toBe('off');
        expect(user.spellcheck).toBe(false);
    });

    it('keeps the username and shows the error after a failed login', async () => {
        const auth = new FakeAuthService();
        auth.login = () => Promise.reject(new Error('Incorrect username or password.'));
        const root = mountApp(auth, new FakeS3Browser());
        await expect.poll(() => root.querySelector('#login-form')).not.toBeNull();
        const form = root.querySelector('#login-form') as HTMLFormElement;
        const user = form.querySelector('input[name=username]') as HTMLInputElement;
        user.value = 'alice';
        (form.querySelector('input[name=password]') as HTMLInputElement).value = 'wrong';

        form.requestSubmit();

        await expect.poll(() => form.querySelector('.error')?.textContent).toBe('Incorrect username or password.');
        expect(root.querySelector('#login-form')).toBe(form);
        expect(user.value).toBe('alice');
        expect((form.querySelector('button[type=submit]') as HTMLButtonElement).disabled).toBe(false);
    });

    it('lists the bucket root with a session', async () => {
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        const s3 = new FakeS3Browser();
        s3.folders.set('', [folderItem('album/')]);

        const root = mountApp(auth, s3);

        await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('album');
    });

    it('shows a message when a track cannot be played', async () => {
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        const s3 = new FakeS3Browser();
        s3.folders.set('', [fileItem('broken.mp3')]);
        s3.presign = async () => `${AUDIO_URL}-missing.mp3`;
        const root = mountApp(auth, s3);
        await expect.poll(() => root.querySelector('.file-list .name')).not.toBeNull();

        (root.querySelector('.file-list .name') as HTMLElement).click();

        await expect.poll(() => root.querySelector('.visible')?.textContent).toMatch(/^Cannot play broken\.mp3: .+/);
    });

    it('keeps the saved position while the track is still loading', async () => {
        const stateKey = 's3-media-player:state';
        localStorage.setItem(stateKey, JSON.stringify({ volume: 1, trackKey: 'a.mp3', currentTime: 1.5, wasPlaying: false }));
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        const s3 = new FakeS3Browser();
        let release!: () => void;
        s3.presign = () => new Promise((resolve) => { release = () => resolve(AUDIO_URL); });
        const root = mountApp(auth, s3);
        await expect.poll(() => release).toBeDefined();

        // Any change of the player state saves it, here the volume
        const volume = root.querySelector('.volume-bar') as HTMLInputElement;
        volume.value = '50';
        volume.dispatchEvent(new Event('input'));

        const saved: unknown = JSON.parse(localStorage.getItem(stateKey)!);
        expect(saved).toMatchObject({ volume: 0.5, trackKey: 'a.mp3', currentTime: 1.5 });
        release();
    });

    it('does not report a restore for a track that was replaced by the user', async () => {
        localStorage.setItem('s3-media-player:state', JSON.stringify({ volume: 1, trackKey: 'a.mp3', currentTime: 1, wasPlaying: false }));
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        const s3 = new FakeS3Browser();
        s3.folders.set('', [fileItem('a.mp3'), fileItem('b.mp3')]);
        // Only the restore of a.mp3 is delayed
        let release!: () => void;
        s3.presign = (key) => key === 'a.mp3' ? new Promise((resolve) => { release = () => resolve(AUDIO_URL); }) : Promise.resolve(AUDIO_URL);
        const root = mountApp(auth, s3);
        await expect.poll(() => release).toBeDefined();

        rowButton(root.querySelectorAll('.file-list li')[1]).click();
        await expect.poll(() => lastPlayer.isPlaying).toBe(true);
        release();
        // The late restore must not replace the track, and a failing one must not show an error either
        await new Promise((resolve) => setTimeout(resolve, 300));

        expect(lastPlayer.currentTrackKey).toBe('b.mp3');
        expect(lastPlayer.isPlaying).toBe(true);
        expect(root.querySelector('.restore-notice')?.textContent).toBe('');
    });

    it('shows a message when playback fails and could not be recovered', async () => {
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        const root = mountApp(auth, new FakeS3Browser());
        await expect.poll(() => root.querySelector('.file-list')).not.toBeNull();

        lastPlayer.onError!(new Error('The server said no'));

        expect(root.querySelector('.restore-notice')?.textContent).toBe('Playback failed: The server said no');
    });

    describe('restoring the saved track', () => {
        const save = (wasPlaying: boolean) => localStorage.setItem('s3-media-player:state', JSON.stringify({ volume: 1, trackKey: 'a.mp3', currentTime: 1, wasPlaying }));
        const loggedIn = () => {
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            return auth;
        };

        it('continues paused when the browser blocks the autoplay', async () => {
            save(true);
            vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValueOnce(new DOMException('Blocked', 'NotAllowedError'));

            const root = mountApp(loggedIn(), new FakeS3Browser());

            await expect.poll(() => root.querySelector('.restore-notice')?.textContent).toMatch(/^Restored at 0:0\d \(tap play to continue\)$/);
            expect(lastPlayer.currentTrackKey).toBe('a.mp3');
            expect(lastPlayer.isPlaying).toBe(false);
        });

        it.each([false, true])('shows a message when the track cannot be loaded (was playing: %s)', async (wasPlaying) => {
            save(wasPlaying);
            const s3 = new FakeS3Browser();
            s3.presign = async () => `${AUDIO_URL}-missing.mp3`;

            const root = mountApp(loggedIn(), s3);

            await expect.poll(() => root.querySelector('.restore-notice')?.textContent).toMatch(/^Cannot restore a\.mp3: .+/);
        });
    });

    it('pauses and resumes with the play button', async () => {
        localStorage.setItem('s3-media-player:state', JSON.stringify({ volume: 1, trackKey: 'a.mp3', currentTime: 0.5, wasPlaying: false }));
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        const root = mountApp(auth, new FakeS3Browser());
        await expect.poll(() => root.querySelector('.restore-notice')?.textContent).toMatch(/^Restored/);
        const button = root.querySelector('.play-pause') as HTMLButtonElement;

        button.click();
        await expect.poll(() => button.getAttribute('aria-label')).toBe('Pause');
        expect(lastPlayer.isPlaying).toBe(true);

        button.click();
        await expect.poll(() => button.getAttribute('aria-label')).toBe('Play');
        expect(lastPlayer.isPlaying).toBe(false);
    });

    it('shows a message when resuming playback is blocked', async () => {
        localStorage.setItem('s3-media-player:state', JSON.stringify({ volume: 1, trackKey: 'a.mp3', currentTime: 0.5, wasPlaying: false }));
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        const root = mountApp(auth, new FakeS3Browser());
        await expect.poll(() => root.querySelector('.restore-notice')?.textContent).toMatch(/^Restored/);
        vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new DOMException('Blocked', 'NotAllowedError'));

        (root.querySelector('.play-pause') as HTMLButtonElement).click();

        await expect.poll(() => root.querySelector('.restore-notice')?.textContent).toBe('Cannot resume playback: Blocked');
    });

    describe('listing errors', () => {
        it('shows the error of a failed listing, and lists the folder after a retry', async () => {
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            const s3 = new FakeS3Browser();
            s3.folders.set('', [folderItem('album/')]);
            s3.listing = () => Promise.reject(new Error('Network down'));
            const root = mountApp(auth, s3);

            await expect.poll(() => root.querySelector('.listing-error .error')?.textContent).toBe(`Cannot list ${config.mediaBucket}: Network down`);
            expect(root.querySelector('.file-list')).toBeNull();
            expect(root.querySelector('.breadcrumb')).not.toBeNull();

            s3.listing = async (prefix) => s3.folders.get(prefix) ?? [];
            (root.querySelector('.retry-btn') as HTMLButtonElement).click();

            await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('album');
            expect(root.querySelector('.listing-error')).toBeNull();
        });

        it('shows the login form when the session has expired, and keeps the saved track', async () => {
            const saved = { volume: 1, trackKey: 'a.mp3', currentTime: 3, wasPlaying: false };
            localStorage.setItem('s3-media-player:state', JSON.stringify(saved));
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            const s3 = new FakeS3Browser();
            s3.listing = () => Promise.reject(new SessionExpiredError());
            const root = mountApp(auth, s3);

            await expect.poll(() => root.querySelector('#login-form .error')?.textContent).toBe('Your session has expired. Please sign in again.');

            expect(root.querySelector('.listing-error')).toBeNull();
            expect(JSON.parse(localStorage.getItem('s3-media-player:state')!)).toMatchObject({ trackKey: 'a.mp3', currentTime: 3 });
        });

        it('shows the login form when the session expires during playback', async () => {
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            const s3 = new FakeS3Browser();
            s3.lifetimeMs = 20 * 60_000;
            s3.folders.set('', [fileItem('a.mp3')]);
            const root = mountApp(auth, s3);
            await expect.poll(() => root.querySelectorAll('.file-list button').length).toBe(1);
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
            try {
                rowButton(root.querySelector('.file-list li')!).click();
                await vi.waitFor(() => expect(lastPlayer.isPlaying).toBe(true));
                s3.presign = () => Promise.reject(new SessionExpiredError());

                await vi.advanceTimersByTimeAsync(16 * 60_000);

                await vi.waitFor(() => expect(root.querySelector('#login-form .error')?.textContent).toBe('Your session has expired. Please sign in again.'));
                expect(lastPlayer.currentTrackKey).toBeNull();
            } finally {
                vi.useRealTimers();
            }
        });

        it('shows the login form when the session expires while browsing', async () => {
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            const s3 = new FakeS3Browser();
            s3.folders.set('', [folderItem('album/')]);
            const root = mountApp(auth, s3);
            await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('album');

            s3.listing = () => Promise.reject(new SessionExpiredError());
            (root.querySelector('.file-list .name') as HTMLElement).click();

            await expect.poll(() => root.querySelector('#login-form')).not.toBeNull();
        });
    });

    describe('stale listings', () => {
        const folder = (name: string) => folderItem(`${name}/`);
        const names = (root: HTMLElement) => [...root.querySelectorAll('.file-list .name')].map((e) => e.textContent);
        const click = (root: HTMLElement, selector: string, text: string) => {
            ([...root.querySelectorAll(selector)].find((e) => e.textContent === text) as HTMLElement).click();
        };

        it('shows the latest folder when listings arrive out of order', async () => {
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            const s3 = new FakeS3Browser();
            s3.folders.set('', [folder('a'), folder('b')]);
            s3.folders.set('a/', [fileItem('a/old.mp3')]);
            const root = mountApp(auth, s3);
            await expect.poll(() => names(root)).toEqual(['a', 'b']);

            // Open a/ and go back to the root before a/ has been listed
            const release = new Map<string, () => void>();
            s3.listing = (prefix) => new Promise((resolve) => release.set(prefix, () => resolve(s3.folders.get(prefix) ?? [])));
            click(root, '.file-list .name', 'a');
            click(root, '.breadcrumb a', config.mediaBucket);
            release.get('')!();
            await expect.poll(() => names(root)).toEqual(['a', 'b']);
            release.get('a/')!();
            await new Promise((resolve) => setTimeout(resolve, 100));

            expect(names(root)).toEqual(['a', 'b']);
            expect([...root.querySelectorAll('.breadcrumb a')].map((e) => e.textContent)).toEqual([config.mediaBucket]);
        });

        it('ignores a listing that arrives after signing out', async () => {
            localStorage.setItem('s3-media-player:state', JSON.stringify({ volume: 1, trackKey: 'a.mp3', currentTime: 0, wasPlaying: false }));
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            const s3 = new FakeS3Browser();
            let release!: () => void;
            s3.listing = () => new Promise((resolve) => { release = () => resolve([folder('a')]); });
            const root = mountApp(auth, s3);
            await expect.poll(() => root.querySelector('.sign-out-btn')).not.toBeNull();

            (root.querySelector('.sign-out-btn') as HTMLButtonElement).click();
            release();
            await new Promise((resolve) => setTimeout(resolve, 100));

            expect(root.querySelector('#login-form')).not.toBeNull();
            expect(lastPlayer.currentTrackKey).toBeNull();
        });
    });

    describe('file list', () => {
        it('moves the playing highlight without rebuilding the list', async () => {
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            const s3 = new FakeS3Browser();
            s3.folders.set('', [folderItem('album/'), fileItem('a.mp3'), fileItem('b.mp3')]);
            vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
            const root = mountApp(auth, s3);
            await expect.poll(() => root.querySelectorAll('.file-list li').length).toBe(3);
            const list = root.querySelector('.file-list')!;
            const rows = [...root.querySelectorAll('.file-list li')] as HTMLElement[];
            const playing = () => [...root.querySelectorAll('.file-list li.playing .name')].map((e) => e.textContent);

            rowButton(rows[1]).click();
            await expect.poll(playing).toEqual(['a.mp3']);
            rowButton(rows[2]).click();
            await expect.poll(playing).toEqual(['b.mp3']);
            lastPlayer.pause();
            lastPlayer.onStateChange!();

            expect(playing()).toEqual(['b.mp3']);
            expect(root.querySelector('.file-list')).toBe(list);
            expect([...root.querySelectorAll('.file-list li')]).toEqual(rows);
        });
    });

    describe('keyboard and screen readers', () => {
        let library: FakeS3Browser;
        async function mountLibrary(): Promise<HTMLElement> {
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            const s3 = library = new FakeS3Browser();
            s3.folders.set('', [folderItem('album/'), fileItem('a.mp3'), fileItem('cover.jpg')]);
            s3.folders.set('album/', [fileItem('album/b.mp3')]);
            vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
            const root = mountApp(auth, s3);
            await expect.poll(() => root.querySelectorAll('.file-list li').length).toBe(3);
            return root;
        }
        const rows = (root: HTMLElement) => [...root.querySelectorAll('.file-list li')];

        it('puts a button in every row, disabled for files that cannot be played', async () => {
            const root = await mountLibrary();

            expect(rows(root).map((li) => [li.querySelector('.name')?.textContent, rowButton(li).disabled])).toEqual([
                ['album', false], ['a.mp3', false], ['cover.jpg', true],
            ]);
        });

        it('opens folders and plays tracks with the keyboard', async () => {
            const root = await mountLibrary();

            rowButton(rows(root)[1]).focus();
            await userEvent.keyboard('{Enter}');
            await expect.poll(() => lastPlayer.currentTrackKey).toBe('a.mp3');

            rowButton(rows(root)[0]).focus();
            await userEvent.keyboard('{Enter}');
            await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('b.mp3');
        });

        describe('focus after opening a folder', () => {
            it('moves to the first item of the folder', async () => {
                const root = await mountLibrary();
                rowButton(rows(root)[0]).focus();

                await userEvent.keyboard('{Enter}');

                await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('b.mp3');
                expect(document.activeElement).toBe(rowButton(rows(root)[0]));
            });

            it('moves to the first item when going up with the breadcrumb', async () => {
                const root = await mountLibrary();
                rowButton(rows(root)[0]).click();
                await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('b.mp3');
                const bucketLink = root.querySelector('.breadcrumb a') as HTMLAnchorElement;
                bucketLink.focus();

                await userEvent.keyboard('{Enter}');

                await expect.poll(() => root.querySelectorAll('.file-list li').length).toBe(3);
                expect(document.activeElement).toBe(rowButton(rows(root)[0]));
            });

            it('moves to the current folder in the breadcrumb when the folder is empty', async () => {
                const root = await mountLibrary();
                rowButton(rows(root)[0]).focus();
                library.folders.set('album/', []);

                await userEvent.keyboard('{Enter}');

                await expect.poll(() => root.querySelector('.file-list .empty')).not.toBeNull();
                expect(document.activeElement).toBe(root.querySelector('.breadcrumb a.current'));
            });

            it('moves to the retry button when the folder cannot be listed', async () => {
                const root = await mountLibrary();
                library.listing = () => Promise.reject(new Error('Offline'));
                rowButton(rows(root)[0]).focus();

                await userEvent.keyboard('{Enter}');

                await expect.poll(() => root.querySelector('.retry-btn')).not.toBeNull();
                expect(document.activeElement).toBe(root.querySelector('.retry-btn'));
            });

            it('does not take the focus when the folder is shown after signing in', async () => {
                const root = await mountLibrary();

                expect(document.activeElement).toBe(document.body);
                expect(root.contains(document.activeElement)).toBe(false);
            });
        });

        it('skips files that cannot be played when tabbing through the list', async () => {
            const root = await mountLibrary();
            rowButton(rows(root)[1]).focus();

            await userEvent.tab();

            expect(document.activeElement).not.toBe(rowButton(rows(root)[2]));
            expect(rows(root).some((li) => li.contains(document.activeElement) && li.querySelector('.name')?.textContent === 'cover.jpg')).toBe(false);
        });

        it('names all controls of the player bar, and the play button follows the state', async () => {
            const root = await mountLibrary();
            const controls = [...root.querySelectorAll('#player-bar button, #player-bar input')];

            expect(controls.map((c) => c.getAttribute('aria-label'))).toEqual(['Previous track', 'Play', 'Next track', 'Seek', 'Volume']);

            rowButton(rows(root)[1]).click();
            await expect.poll(() => lastPlayer.currentTrackKey).toBe('a.mp3');
            vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(false);
            lastPlayer.onStateChange!();

            expect(root.querySelector('.play-pause')?.getAttribute('aria-label')).toBe('Pause');
            expect(rows(root)[1].getAttribute('aria-current')).toBe('true');
            expect(rows(root)[0].hasAttribute('aria-current')).toBe(false);
        });
    });

    describe('signing out', () => {
        const stateKey = 's3-media-player:state';

        async function mountPlaying(): Promise<{ root: HTMLElement; auth: FakeAuthService }> {
            localStorage.setItem(stateKey, JSON.stringify({ volume: 0.4, trackKey: 'album/a.mp3', currentTime: 0.5, wasPlaying: false }));
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            const s3 = new FakeS3Browser();
            s3.folders.set('', [folderItem('album/')]);
            s3.folders.set('album/', [fileItem('album/a.mp3')]);
            const root = mountApp(auth, s3);
            await expect.poll(() => lastPlayer.currentTrackKey).toBe('album/a.mp3');
            return { root, auth };
        }

        it('forgets the track but keeps the volume', async () => {
            const { root } = await mountPlaying();

            (root.querySelector('.sign-out-btn') as HTMLButtonElement).click();
            await new Promise((resolve) => setTimeout(resolve, 100));

            expect(JSON.parse(localStorage.getItem(stateKey)!)).toEqual({ volume: 0.4, trackKey: null, currentTime: 0, wasPlaying: false });
        });

        it('shows the next user the bucket root without a track', async () => {
            const { root, auth } = await mountPlaying();
            (root.querySelector('.sign-out-btn') as HTMLButtonElement).click();
            await expect.poll(() => root.querySelector('#login-form')).not.toBeNull();

            const form = root.querySelector('#login-form') as HTMLFormElement;
            (form.querySelector('input[name=username]') as HTMLInputElement).value = 'bob';
            (form.querySelector('input[name=password]') as HTMLInputElement).value = 'secret';
            form.requestSubmit();

            await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('album');
            expect(auth.loggedIn).toBe(true);
            expect(lastPlayer.currentTrackKey).toBeNull();
            expect(root.querySelector('.track-name')?.textContent).toBe('No track selected');
        });
    });

    describe('seek bar', () => {
        async function mountPaused(configure: (s3: FakeS3Browser) => void = () => {}): Promise<{ root: HTMLElement; bar: HTMLInputElement }> {
            // The test track is two seconds long, so 0.5 s is 25 %
            localStorage.setItem('s3-media-player:state', JSON.stringify({ volume: 1, trackKey: 'a.mp3', currentTime: 0.5, wasPlaying: false }));
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            const s3 = new FakeS3Browser();
            s3.folders.set('', [fileItem('a.mp3')]);
            configure(s3);
            const root = mountApp(auth, s3);
            await expect.poll(() => root.querySelector('.restore-notice')?.textContent).toMatch(/^Restored/);
            const bar = root.querySelector('.seek-bar') as HTMLInputElement;
            expect(Number(bar.value)).toBeCloseTo(25, 0);
            return { root, bar };
        }
        const fire = (bar: HTMLElement, ...types: string[]) => types.forEach((type) => bar.dispatchEvent(
            type.startsWith('pointer') ? new PointerEvent(type, { bubbles: true }) : new MouseEvent(type, { bubbles: true }),
        ));
        /** Plays on to 75 % and reports it like the audio element does. */
        const advance = () => {
            lastPlayer.seekToPct(0.75);
            lastPlayer.onTimeUpdate!();
        };

        it('moves the thumb back to the start when the next track is loading', async () => {
            const { root, bar } = await mountPaused((s3) => {
                s3.folders.set('', [fileItem('a.mp3'), fileItem('b.mp3')]);
                // The next track never gets a duration
                s3.presign = async (key) => key === 'b.mp3' ? `${AUDIO_URL}-missing.mp3` : AUDIO_URL;
            });

            (root.querySelectorAll('.file-list .row-btn')[1] as HTMLButtonElement).click();

            await expect.poll(() => Number(bar.value)).toBe(0);
        });

        it('follows the playback again after the thumb was clicked without moving it', async () => {
            const { bar } = await mountPaused();

            fire(bar, 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click');
            await expect.poll(() => lastPlayer.currentTime).toBeCloseTo(0.5, 1);
            advance();

            await expect.poll(() => Number(bar.value)).toBeCloseTo(75, 0);
        });

        it('does not follow the playback while the pointer is down, and seeks when it is released', async () => {
            const { bar } = await mountPaused();

            fire(bar, 'pointerdown', 'mousedown');
            bar.value = '50';
            fire(bar, 'input');
            advance();
            expect(Number(bar.value)).toBe(50);
            fire(bar, 'pointerup', 'mouseup');

            expect(lastPlayer.currentTime).toBeCloseTo(1, 1);
            expect(Number(bar.value)).toBeCloseTo(50, -1);
        });

        it('gives up the seek when the pointer is cancelled', async () => {
            const { bar } = await mountPaused();

            fire(bar, 'pointerdown');
            bar.value = '90';
            fire(bar, 'input', 'pointercancel');

            expect(lastPlayer.currentTime).toBeCloseTo(0.5, 1);
            expect(Number(bar.value)).toBeCloseTo(25, 0);
        });

        it('seeks to the clicked position, with a real mouse click', async () => {
            const { bar } = await mountPaused();

            // The middle of the bar, where the thumb is not
            await userEvent.click(bar);

            await expect.poll(() => lastPlayer.currentTime).toBeCloseTo(1, 0);
            expect(Number(bar.value)).toBeCloseTo(50, -1);
            advance();
            await expect.poll(() => Number(bar.value)).toBeCloseTo(75, 0);
        });

        it('seeks with the keyboard', async () => {
            const { bar } = await mountPaused();
            bar.focus();

            await userEvent.keyboard('{Home}');

            await expect.poll(() => lastPlayer.currentTime).toBeLessThan(0.1);
        });
    });

    describe('files that cannot be played', () => {
        const file = fileItem;

        async function mountAlbum(): Promise<HTMLElement> {
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            const s3 = new FakeS3Browser();
            s3.folders.set('', [file('a.mp3'), file('cover.jpg'), file('b.mp3'), file('notes.txt')]);
            vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
            const root = mountApp(auth, s3);
            await expect.poll(() => root.querySelectorAll('.file-list li').length).toBe(4);
            return root;
        }
        const row = (root: HTMLElement, name: string) =>
            [...root.querySelectorAll('.file-list li')].find((li) => li.querySelector('.name')?.textContent === name) as HTMLElement;

        it('shows them, marked as not playable', async () => {
            const root = await mountAlbum();

            expect(row(root, 'cover.jpg').classList.contains('other')).toBe(true);
            expect(row(root, 'notes.txt').classList.contains('other')).toBe(true);
            expect(row(root, 'a.mp3').classList.contains('other')).toBe(false);
        });

        it('does not play them', async () => {
            const root = await mountAlbum();

            rowButton(row(root, 'cover.jpg')).click();
            await new Promise((resolve) => setTimeout(resolve, 100));

            expect(lastPlayer.currentTrackKey).toBeNull();
        });

        it('skips them with next and previous', async () => {
            const root = await mountAlbum();
            rowButton(row(root, 'a.mp3')).click();
            await expect.poll(() => lastPlayer.currentTrackKey).toBe('a.mp3');

            (root.querySelector('button[aria-label="Next track"]') as HTMLButtonElement).click();
            await expect.poll(() => lastPlayer.currentTrackKey).toBe('b.mp3');
            (root.querySelector('button[aria-label="Next track"]') as HTMLButtonElement).click();
            await new Promise((resolve) => setTimeout(resolve, 100));

            expect(lastPlayer.currentTrackKey).toBe('b.mp3');
            (root.querySelector('button[aria-label="Previous track"]') as HTMLButtonElement).click();
            await expect.poll(() => lastPlayer.currentTrackKey).toBe('a.mp3');
        });
    });

    describe('playback queue', () => {
        const file = fileItem;

        function libraryWithAlbum(): FakeS3Browser {
            const s3 = new FakeS3Browser();
            s3.folders.set('', [folderItem('album/'), folderItem('other/'), file('root.mp3')]);
            s3.folders.set('album/', [file('album/a.mp3'), file('album/b.mp3'), file('album/c.mp3')]);
            s3.folders.set('other/', [file('other/x.mp3')]);
            return s3;
        }
        const trackName = (root: HTMLElement) => root.querySelector('.track-name')?.textContent;
        const click = (root: HTMLElement, selector: string, text: string) => {
            const element = [...root.querySelectorAll(selector)].find((e) => e.textContent === text);
            if (!element) throw new Error(`No ${selector} with text ${text}`);
            (element as HTMLElement).click();
        };
        // The queue does not depend on real playback, which fails without an audio device
        beforeEach(() => {
            vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
        });

        const button = (root: HTMLElement, label: string) => root.querySelector(`button[aria-label="${label} track"]`) as HTMLButtonElement;

        async function startAlbum(trackFile: string): Promise<HTMLElement> {
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            const root = mountApp(auth, libraryWithAlbum());
            await expect.poll(() => root.querySelector('.file-list')).not.toBeNull();
            click(root, '.file-list .name', 'album');
            await expect.poll(() => [...root.querySelectorAll('.file-list .name')].map((e) => e.textContent)).toContain(trackFile);
            click(root, '.file-list .name', trackFile);
            await expect.poll(() => trackName(root)).toBe(trackFile);
            return root;
        }

        it('plays the next and previous track of the started folder while browsing elsewhere', async () => {
            const root = await startAlbum('b.mp3');
            click(root, '.breadcrumb a', config.mediaBucket);
            await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('album');
            click(root, '.file-list .name', 'other');
            await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('x.mp3');

            button(root, 'Next').click();
            await expect.poll(() => trackName(root)).toBe('c.mp3');
            button(root, 'Previous').click();
            await expect.poll(() => trackName(root)).toBe('b.mp3');
            button(root, 'Previous').click();
            await expect.poll(() => trackName(root)).toBe('a.mp3');
        });

        it('continues with the next track of the started folder at the end of a track', async () => {
            const root = await startAlbum('a.mp3');
            click(root, '.breadcrumb a', config.mediaBucket);

            lastPlayer.onEnded!();

            await expect.poll(() => trackName(root)).toBe('b.mp3');
        });

        it('uses the folder of the clicked track after starting another one', async () => {
            const root = await startAlbum('a.mp3');
            click(root, '.breadcrumb a', config.mediaBucket);
            await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('album');
            click(root, '.file-list .name', 'other');
            await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('x.mp3');
            click(root, '.file-list .name', 'x.mp3');
            await expect.poll(() => trackName(root)).toBe('x.mp3');

            button(root, 'Next').click();
            await new Promise((resolve) => setTimeout(resolve, 100));

            expect(trackName(root)).toBe('x.mp3');
        });

        it('shows the folder of the saved track after a reload, and plays on from there', async () => {
            localStorage.setItem('s3-media-player:state', JSON.stringify({ volume: 1, trackKey: 'album/b.mp3', currentTime: 0.5, wasPlaying: false }));
            const auth = new FakeAuthService();
            auth.loggedIn = true;
            const root = mountApp(auth, libraryWithAlbum());

            await expect.poll(() => trackName(root)).toBe('b.mp3');
            expect([...root.querySelectorAll('.file-list .name')].map((e) => e.textContent)).toEqual(['a.mp3', 'b.mp3', 'c.mp3']);
            expect([...root.querySelectorAll('.breadcrumb a')].map((e) => e.textContent)).toEqual([config.mediaBucket, 'album']);

            button(root, 'Next').click();
            await expect.poll(() => trackName(root)).toBe('c.mp3');
        });
    });

    describe('first login', () => {
        async function signInWithTemporaryPassword(auth: FakeAuthService): Promise<HTMLElement> {
            auth.needsNewPassword = true;
            const s3 = new FakeS3Browser();
            s3.folders.set('', [folderItem('album/')]);
            const root = mountApp(auth, s3);
            await expect.poll(() => root.querySelector('#login-form')).not.toBeNull();
            submit(root, { username: 'user', password: 'temporary' });
            await expect.poll(() => root.querySelector('#new-password-form')).not.toBeNull();
            return root;
        }

        function submit(root: HTMLElement, values: Record<string, string>): void {
            for (const [name, value] of Object.entries(values)) {
                root.querySelector<HTMLInputElement>(`input[name="${name}"]`)!.value = value;
            }
            root.querySelector('form')!.requestSubmit();
        }

        const errorText = (root: HTMLElement) => root.querySelector('.error')?.textContent;

        it('lists the bucket root after setting a new password', async () => {
            const root = await signInWithTemporaryPassword(new FakeAuthService());

            submit(root, { 'new-password': 'Secret!1', 'confirm-password': 'Secret!1' });

            await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('album');
        });

        it('rejects a confirmation that does not match', async () => {
            const auth = new FakeAuthService();
            const check = vi.spyOn(auth, 'checkPassword');
            const root = await signInWithTemporaryPassword(auth);

            submit(root, { 'new-password': 'Secret!1', 'confirm-password': 'Secret!2' });

            expect(errorText(root)).toBe('The passwords do not match.');
            expect(check).not.toHaveBeenCalled();
        });

        it('shows policy errors and allows another attempt', async () => {
            const auth = new FakeAuthService();
            auth.checkPassword = async (password) => {
                if (password.length < 6) throw new Error('Password does not conform to policy');
            };
            const root = await signInWithTemporaryPassword(auth);

            submit(root, { 'new-password': 'short', 'confirm-password': 'short' });
            await expect.poll(() => errorText(root)).toBe('Password does not conform to policy');
            expect(root.querySelector<HTMLInputElement>('input[name="new-password"]')!.value).toBe('short');

            submit(root, { 'new-password': 'Secret!1', 'confirm-password': 'Secret!1' });
            await expect.poll(() => root.querySelector('.file-list')).not.toBeNull();
        });

        it('can go back to the login form', async () => {
            const root = await signInWithTemporaryPassword(new FakeAuthService());

            root.querySelector<HTMLButtonElement>('.link-btn')!.click();

            expect(root.querySelector('#login-form')).not.toBeNull();
        });
    });
});
