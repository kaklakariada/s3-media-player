import { afterEach, describe, expect, it, vi } from 'vitest';
import { basename, isAudioFile, parentPrefix, S3Browser } from './s3';
import type { AuthService } from './auth';

describe('basename', () => {
    it('returns last segment for files', () => {
        expect(basename('music/album/track.mp3')).toBe('track.mp3');
    });

    it('returns folder name for folder prefixes', () => {
        expect(basename('music/album/')).toBe('album');
    });

    it('returns input for single segment paths', () => {
        expect(basename('track.mp3')).toBe('track.mp3');
        expect(basename('folder/')).toBe('folder');
    });
});

describe('S3Browser.list', () => {
    const page = (content: { folders?: string[]; files?: string[]; next?: string }) => `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <IsTruncated>${content.next ? 'true' : 'false'}</IsTruncated>
  ${content.next ? `<NextContinuationToken>${content.next}</NextContinuationToken>` : ''}
  ${(content.files ?? []).map((key) => `<Contents><Key>${key}</Key></Contents>`).join('')}
  ${(content.folders ?? []).map((prefix) => `<CommonPrefixes><Prefix>${prefix}</Prefix></CommonPrefixes>`).join('')}
</ListBucketResult>`;

    /** Answers the requests to S3 with the given pages, and records their URLs. */
    function serve(pages: string[]): URL[] {
        const urls: URL[] = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            urls.push(new URL(new Request(input, init).url));
            return new Response(pages.shift(), { headers: { 'content-type': 'application/xml' } });
        });
        return urls;
    }
    const auth = {
        getCredentials: async () => ({ accessKeyId: 'key', secretAccessKey: 'secret' }),
    } as unknown as AuthService;

    afterEach(() => vi.restoreAllMocks());

    it('returns the folders before the files', async () => {
        serve([page({ files: ['music/a.mp3', 'music/'], folders: ['music/album/'] })]);

        const items = await new S3Browser(auth).list('music/');

        expect(items).toEqual([
            { key: 'music/album/', name: 'album', isFolder: true, isAudio: false },
            { key: 'music/a.mp3', name: 'a.mp3', isFolder: false, isAudio: true },
        ]);
    });

    it('lists files that cannot be played too', async () => {
        serve([page({ files: ['m/cover.jpg', 'm/a.mp3', 'm/notes.txt'], folders: ['m/x/'] })]);

        const items = await new S3Browser(auth).list('m/');

        expect(items.map((i) => [i.key, i.isAudio])).toEqual([['m/x/', false], ['m/cover.jpg', false], ['m/a.mp3', true], ['m/notes.txt', false]]);
    });

    it('combines the entries of all pages', async () => {
        const urls = serve([
            page({ files: ['a.mp3'], folders: ['x/'], next: 'token-1' }),
            page({ files: ['b.mp3'], folders: ['y/'], next: 'token-2' }),
            page({ files: ['c.mp3'] }),
        ]);

        const items = await new S3Browser(auth).list('');

        expect(items.map((i) => i.key)).toEqual(['x/', 'y/', 'a.mp3', 'b.mp3', 'c.mp3']);
        expect(urls.map((u) => u.searchParams.get('continuation-token'))).toEqual([null, 'token-1', 'token-2']);
    });
});

describe('isAudioFile', () => {
    it.each(['a.mp3', 'music/album/01 Track.mp3', 'LOUD.MP3', 'x.y.Mp3', 'a.m4a', 'a.aac', 'a.ogg', 'a.oga', 'a.opus', 'a.flac', 'a.wav', 'a.weba'])('accepts %s', (key) => {
        expect(isAudioFile(key)).toBe(true);
    });

    it.each(['cover.jpg', 'notes.txt', 'video.mp4', 'archive.zip', 'music/album/', 'mp3', 'track.mp3.bak', 'folder.mp3/readme', '', '.mp3', 'music/.mp3', 'track.'])('rejects %s', (key) => {
        expect(isAudioFile(key)).toBe(false);
    });
});

describe('parentPrefix', () => {
    it('returns the folder of a file', () => {
        expect(parentPrefix('music/album/track.mp3')).toBe('music/album/');
    });

    it('returns an empty prefix for files in the root', () => {
        expect(parentPrefix('track.mp3')).toBe('');
    });
});

describe('S3Browser.presignUrl', () => {
    /** Credentials that expire in `lifetimeMs`, and the minimum lifetime that was asked for. */
    function browserWith(lifetimeMs: number): { s3: S3Browser; requested: number[] } {
        const requested: number[] = [];
        const auth = {
            getCredentials: async (minLifetimeMs: number) => {
                requested.push(minLifetimeMs);
                return { accessKeyId: 'key', secretAccessKey: 'secret', expiration: new Date(Date.now() + lifetimeMs) };
            },
        } as unknown as AuthService;
        return { s3: new S3Browser(auth), requested };
    }
    const expiresParam = (url: string) => Number(new URL(url).searchParams.get('X-Amz-Expires'));

    it('is valid for one hour with fresh credentials', async () => {
        const { s3 } = browserWith(12 * 3600_000);

        const { url, expiresAt } = await s3.presignUrl('music/a.mp3');

        expect(expiresParam(url)).toBe(3600);
        expect(expiresAt - Date.now()).toBeCloseTo(3600_000, -3);
    });

    it('is valid for one hour with credentials that do not expire', async () => {
        const auth = { getCredentials: async () => ({ accessKeyId: 'key', secretAccessKey: 'secret' }) } as unknown as AuthService;

        const { url, expiresAt } = await new S3Browser(auth).presignUrl('music/a.mp3');

        expect(expiresParam(url)).toBe(3600);
        expect(expiresAt - Date.now()).toBeCloseTo(3600_000, -3);
    });

    it('does not outlive the credentials', async () => {
        const { s3 } = browserWith(20 * 60_000);

        const { url, expiresAt } = await s3.presignUrl('music/a.mp3');

        expect(expiresParam(url)).toBeLessThanOrEqual(20 * 60);
        expect(expiresParam(url)).toBeGreaterThan(19 * 60);
        expect(expiresAt - Date.now()).toBeLessThanOrEqual(20 * 60_000);
    });

    it('asks for credentials that outlast a refresh of the URL', async () => {
        const { s3, requested } = browserWith(3600_000);

        await s3.presignUrl('music/a.mp3');

        expect(requested[0]).toBeGreaterThanOrEqual(10 * 60_000);
    });
});
