import { describe, expect, it } from 'vitest';
import { basename, parentPrefix, S3Browser } from './s3';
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
