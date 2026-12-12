import { S3Client, GetObjectCommand, paginateListObjectsV2 } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { AuthService } from './auth';
import config from './config';

/** A presigned URL and the time (epoch milliseconds) when it stops working. */
export interface PresignedUrl {
    url: string;
    expiresAt: number;
}

/** Longest validity of a presigned URL. */
const MAX_URL_LIFETIME_SECONDS = 3600;

/**
 * Shortest remaining validity of the credentials that sign a URL. A URL stops
 * working when its credentials expire, whatever its own expiry says. Must be
 * well above the time that the player needs to replace a URL.
 */
const MIN_URL_LIFETIME_MS = 15 * 60 * 1000;

/**
 * File extensions (lower case, without the dot) of the audio formats that
 * browsers play natively. Whether one browser supports a format, e.g. flac
 * or opus, depends on the browser. Playing an unsupported file shows an error.
 */
export const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wav', 'weba'];

export interface S3Item {
    key: string;
    name: string;
    isFolder: boolean;
    /** A file that the player can play, see isAudioFile(). Always false for folders. */
    isAudio: boolean;
}

/**
 * Thin S3 wrapper that authenticates each request with Cognito Identity Pool
 * credentials. Every request uses a short-lived S3Client with credentials
 * from AuthService, which caches them. A long-lived client would keep using
 * the credentials that it fetched first, and so cannot guarantee how long
 * they stay valid.
 */
export class S3Browser {
    constructor(private readonly auth: AuthService) {}

    /**
     * Lists the immediate children of `prefix` (folders and files, also those
     * that cannot be played, see isAudioFile()). S3 returns
     * at most 1000 entries per request, so this reads all pages.
     */
    async list(prefix: string): Promise<S3Item[]> {
        const folders: S3Item[] = [];
        const files: S3Item[] = [];

        await this.withClient(undefined, async ({ client }) => {
            const pages = paginateListObjectsV2({ client }, { Bucket: config.mediaBucket, Prefix: prefix, Delimiter: '/' });
            for await (const page of pages) {
                for (const p of page.CommonPrefixes ?? []) {
                    folders.push({ key: p.Prefix!, name: basename(p.Prefix!), isFolder: true, isAudio: false });
                }
                for (const o of page.Contents ?? []) {
                    if (o.Key === prefix) continue; // the "directory itself" entry
                    files.push({ key: o.Key!, name: basename(o.Key!), isFolder: false, isAudio: isAudioFile(o.Key!) });
                }
            }
        });

        return [...folders, ...files];
    }

    /**
     * Creates a presigned GET URL for `key`. It is valid for one hour, or less
     * if the credentials that sign it expire earlier.
     */
    async presignUrl(key: string): Promise<PresignedUrl> {
        return this.withClient(MIN_URL_LIFETIME_MS, async ({ client, credentials }) => {
            const now = Date.now();
            const credentialSeconds = credentials.expiration
                ? Math.floor((credentials.expiration.getTime() - now) / 1000)
                : Number.POSITIVE_INFINITY;
            const expiresIn = Math.max(1, Math.min(MAX_URL_LIFETIME_SECONDS, credentialSeconds));

            const url = await getSignedUrl(client, new GetObjectCommand({ Bucket: config.mediaBucket, Key: key }), { expiresIn });
            return { url, expiresAt: now + expiresIn * 1000 };
        });
    }

    /**
     * Runs `action` with a client that signs with credentials valid for at
     * least `minLifetimeMs` (default of AuthService if undefined).
     */
    private async withClient<T>(
        minLifetimeMs: number | undefined,
        action: (session: { client: S3Client; credentials: Awaited<ReturnType<AuthService['getCredentials']>> }) => Promise<T>,
    ): Promise<T> {
        const credentials = await this.auth.getCredentials(minLifetimeMs);
        const client = new S3Client({ region: config.region, credentials });
        try {
            return await action({ client, credentials });
        } finally {
            client.destroy();
        }
    }
}

/**
 * True for the files that the player can play, by extension, ignoring the case.
 * The dot must be in the file name and not its first character, so '.mp3' is a hidden file.
 */
export function isAudioFile(key: string): boolean {
    const extension = /[^/]\.([^./]+)$/.exec(key)?.[1];
    return extension !== undefined && AUDIO_EXTENSIONS.includes(extension.toLowerCase());
}

/** The folder that contains `key`, as a prefix: 'a/b.mp3' → 'a/', 'b.mp3' → ''. */
export function parentPrefix(key: string): string {
    return key.slice(0, key.lastIndexOf('/') + 1);
}

export function basename(path: string): string {
    const p = path.endsWith('/') ? path.slice(0, -1) : path;
    return p.slice(p.lastIndexOf('/') + 1);
}
