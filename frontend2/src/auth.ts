import { Amplify } from 'aws-amplify';
import { confirmSignIn, fetchAuthSession, signIn, signOut, type SignInOutput } from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';
import { fromCognitoIdentityPool } from '@aws-sdk/credential-provider-cognito-identity';
import config from './config';
import { clockTime, createLog, describeDuration } from './log';

const log = createLog('Auth');

type CredentialProvider = ReturnType<typeof fromCognitoIdentityPool>;
type Credentials = Awaited<ReturnType<CredentialProvider>>;

/** Default for getCredentials(): requests without a need for a long lifetime. */
const DEFAULT_MIN_CREDENTIAL_LIFETIME_MS = 60_000;

/** There is no session, or it can no longer be refreshed. The user has to sign in again. */
export class SessionExpiredError extends Error {
    constructor() {
        super('Not logged in');
        this.name = 'SessionExpiredError';
    }
}

export type LoginResult = { status: 'success' } | { status: 'newPasswordRequired' };

// Amplify only handles the User Pool. Identity Pool credentials come from the AWS SDK.
Amplify.configure({
    Auth: {
        Cognito: {
            userPoolId: config.userPoolId,
            userPoolClientId: config.userPoolClientId,
        },
    },
});

// Amplify refreshes the tokens by itself, so this is the only way to see it
Hub.listen('auth', ({ payload }) => {
    switch (payload.event) {
        case 'signedIn':
            log.info('Signed in');
            break;
        case 'signedOut':
            log.info('Signed out');
            break;
        case 'tokenRefresh':
            log.info('Refreshed the Cognito tokens');
            break;
        case 'tokenRefresh_failure':
            log.warn(`Refreshing the Cognito tokens failed: ${payload.data.error?.message ?? 'unknown error'}`);
            break;
    }
});

/**
 * Wraps Cognito User Pool authentication and Identity Pool credential exchange.
 *
 * Flow:
 *   1. login()           → authenticates against the User Pool. Amplify stores
 *      the tokens. Users with a temporary password must call
 *      completeNewPassword() first.
 *   2. getCredentials()  → exchanges the current ID token for temporary AWS
 *                          credentials via the Identity Pool
 *   3. The credentials are cached until they are about to expire. The
 *      credential provider is cached by ID token. When Amplify refreshes
 *      the tokens (via the refresh token), a new provider is created with the
 *      updated token so Identity Pool credentials stay current.
 */
export class AuthService {
    private cachedIdToken: string | null = null;
    private credProvider: CredentialProvider | null = null;
    private cachedCredentials: Credentials | null = null;
    /** The running fetch of credentials, shared by all callers that need them meanwhile. */
    private fetching: { provider: CredentialProvider; promise: Promise<Credentials> } | null = null;
    /** Counts sign-outs. A request that started before one must not store anything after it. */
    private sessionNumber = 0;
    private newPasswordPending = false;
    private signingOut: Promise<void> = Promise.resolve();

    async login(username: string, password: string): Promise<LoginResult> {
        // Amplify rejects signIn() while tokens are stored, e.g. after a failed restore.
        // This also waits for a running sign-out, so that it cannot remove the new tokens.
        await this.logout();
        const { nextStep } = await signIn({ username, password });
        return this.toLoginResult(nextStep);
    }

    /**
     * Replaces the temporary password after login() returned 'newPasswordRequired'.
     * Can be called again if it fails, e.g. because of the password policy.
     */
    async completeNewPassword(password: string): Promise<void> {
        if (!this.newPasswordPending) throw new Error('No password change pending, please sign in again');
        const { nextStep } = await confirmSignIn({ challengeResponse: password });
        this.toLoginResult(nextStep);
    }

    /** Removes the stored tokens and revokes the refresh token. */
    logout(): Promise<void> {
        this.newPasswordPending = false;
        this.sessionNumber++;
        this.cachedIdToken = null;
        this.credProvider = null;
        this.cachedCredentials = null;
        this.fetching = null;
        const signOutRun = this.signingOut.then(() => signOut());
        // The next sign-out or login waits for this one, but must not fail because of it
        this.signingOut = signOutRun.catch(() => undefined);
        return signOutRun;
    }

    /**
     * Restores an existing session from local storage.
     * Throws if no user / valid session is found. Call on app startup.
     */
    async restoreSession(): Promise<void> {
        await this.getIdToken();
        log.info('Restored the session');
    }

    /**
     * Returns temporary AWS credentials derived from the current Cognito session.
     * Caches the Identity Pool credential provider; recreates it when the
     * Cognito ID token has been refreshed.
     *
     * The credentials stay valid for at least `minLifetimeMs`. Cached
     * credentials that expire sooner are replaced by new ones. Anything signed
     * with them, e.g. a presigned URL, stops working when they expire.
     *
     * Calls that overlap share one fetch. Throws SessionExpiredError if the
     * user signs out while the credentials are requested, so that nobody
     * receives the credentials of a signed-out user.
     */
    async getCredentials(minLifetimeMs = DEFAULT_MIN_CREDENTIAL_LIFETIME_MS): Promise<Credentials> {
        const sessionNumber = this.sessionNumber;
        const idToken = await this.getIdToken();
        if (sessionNumber !== this.sessionNumber) throw new SessionExpiredError();

        // Why new credentials are needed, for the log
        let reason: string | null = null;
        if (idToken !== this.cachedIdToken || !this.credProvider) {
            reason = this.cachedIdToken === null ? 'none cached' : 'the ID token changed';
            this.cachedIdToken = idToken;
            this.cachedCredentials = null;
            const loginKey = `cognito-idp.${config.region}.amazonaws.com/${config.userPoolId}`;
            this.credProvider = fromCognitoIdentityPool({
                clientConfig: { region: config.region },
                identityPoolId: config.identityPoolId,
                logins: { [loginKey]: idToken },
            });
        }

        const cached = this.cachedCredentials;
        if (cached && lifetimeMs(cached) >= minLifetimeMs) return cached;
        const fetchReason = reason
            ?? (cached
                ? `the cached ones expire in ${describeDuration(lifetimeMs(cached))}, less than the ${describeDuration(minLifetimeMs)} needed`
                : 'none cached');

        const provider = this.credProvider;
        if (this.fetching?.provider !== provider) {
            const promise: Promise<Credentials> = provider()
                .then((credentials) => {
                    // Do not keep credentials of a user who signed out in the meantime
                    if (provider === this.credProvider) this.cachedCredentials = credentials;
                    const validity = credentials.expiration ? `valid until ${clockTime(credentials.expiration.getTime())}` : 'without expiry';
                    log.info(`Fetched new AWS credentials, ${validity} (reason: ${fetchReason})`);
                    return credentials;
                }, (err: unknown) => {
                    log.warn(`Fetching new AWS credentials failed: ${err instanceof Error ? err.message : String(err)}`);
                    throw err;
                })
                .finally(() => {
                    if (this.fetching?.promise === promise) this.fetching = null;
                });
            this.fetching = { provider, promise };
        }
        const credentials = await this.fetching.promise;
        if (sessionNumber !== this.sessionNumber) throw new SessionExpiredError();
        return credentials;
    }

    /** Throws for all other steps, as this app cannot complete them. */
    private toLoginResult(nextStep: SignInOutput['nextStep']): LoginResult {
        this.newPasswordPending = false;
        if (nextStep.signInStep === 'DONE') return { status: 'success' };

        if (nextStep.signInStep !== 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED') {
            throw new Error(`Sign-in requires the step ${nextStep.signInStep}, which this app does not support`);
        }
        if (nextStep.missingAttributes?.length) {
            throw new Error(`Sign-in requires additional user attributes (${nextStep.missingAttributes.join(', ')}), which this app does not support`);
        }
        this.newPasswordPending = true;
        return { status: 'newPasswordRequired' };
    }

    /** Amplify refreshes expired tokens before returning them. */
    private async getIdToken(): Promise<string> {
        const { tokens } = await fetchAuthSession();
        if (!tokens?.idToken) throw new SessionExpiredError();
        return tokens.idToken.toString();
    }
}

/** Remaining validity of credentials, infinite if they do not expire. */
function lifetimeMs(credentials: Credentials): number {
    return credentials.expiration ? credentials.expiration.getTime() - Date.now() : Number.POSITIVE_INFINITY;
}
