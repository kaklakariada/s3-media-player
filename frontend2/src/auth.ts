import {
    CognitoUserPool,
    CognitoUser,
    AuthenticationDetails,
    CognitoUserSession,
} from 'amazon-cognito-identity-js';
import { fromCognitoIdentityPool } from '@aws-sdk/credential-provider-cognito-identity';
import config from './config';

type CredentialProvider = ReturnType<typeof fromCognitoIdentityPool>;

export type LoginResult = { status: 'success' } | { status: 'newPasswordRequired' };

type AuthCallbacks = Parameters<CognitoUser['authenticateUser']>[1];

const userPool = new CognitoUserPool({
    UserPoolId: config.userPoolId,
    ClientId: config.userPoolClientId,
});

/**
 * Wraps Cognito User Pool authentication and Identity Pool credential exchange.
 *
 * Flow:
 *   1. login()           → authenticates against the User Pool, stores session.
 *      Users with a temporary password must call completeNewPassword() first.
 *   2. getCredentials()  → exchanges the current ID token for temporary AWS
 *                          credentials via the Identity Pool
 *   3. The credential provider is cached by ID token. When the Cognito session
 *      is silently refreshed (via the refresh token), a new provider is created
 *      with the updated token so Identity Pool credentials stay current.
 */
export class AuthService {
    private session: CognitoUserSession | null = null;
    private cachedIdToken: string | null = null;
    private credProvider: CredentialProvider | null = null;

    /** User waiting to replace the temporary password. */
    private pendingUser: CognitoUser | null = null;

    async login(username: string, password: string): Promise<LoginResult> {
        this.pendingUser = null;
        const user = new CognitoUser({ Username: username, Pool: userPool });
        const authDetails = new AuthenticationDetails({ Username: username, Password: password });
        return new Promise((resolve, reject) => {
            user.authenticateUser(authDetails, this.authCallbacks(user, resolve, reject));
        });
    }

    /**
     * Replaces the temporary password after login() returned 'newPasswordRequired'.
     * Can be called again if it fails, e.g. because of the password policy.
     */
    async completeNewPassword(password: string): Promise<void> {
        const user = this.pendingUser;
        if (!user) throw new Error('No password change pending, please sign in again');
        await new Promise<LoginResult>((resolve, reject) => {
            // No attributes: those in the challenge, e.g. email_verified, are read-only
            user.completeNewPasswordChallenge(password, {}, this.authCallbacks(user, resolve, reject));
        });
    }

    logout(): void {
        userPool.getCurrentUser()?.signOut();
        this.session = null;
        this.pendingUser = null;
        this.cachedIdToken = null;
        this.credProvider = null;
    }

    /** Returns true when a local user record exists (may still need session refresh). */
    isLoggedIn(): boolean {
        return userPool.getCurrentUser() !== null;
    }

    /**
     * Restores an existing session from local storage.
     * Throws if no user / valid session is found. Call on app startup.
     */
    async restoreSession(): Promise<void> {
        const user = userPool.getCurrentUser();
        if (!user) throw new Error('No stored user');
        await this.loadSession(user);
    }

    /**
     * Returns temporary AWS credentials derived from the current Cognito session.
     * Caches the Identity Pool credential provider; recreates it when the
     * Cognito ID token has been refreshed.
     */
    async getCredentials(): Promise<Awaited<ReturnType<CredentialProvider>>> {
        const session = await this.getValidSession();
        const idToken = session.getIdToken().getJwtToken();

        if (idToken !== this.cachedIdToken || !this.credProvider) {
            this.cachedIdToken = idToken;
            const loginKey = `cognito-idp.${config.region}.amazonaws.com/${config.userPoolId}`;
            this.credProvider = fromCognitoIdentityPool({
                clientConfig: { region: config.region },
                identityPoolId: config.identityPoolId,
                logins: { [loginKey]: idToken },
            });
        }

        return this.credProvider();
    }

    /** Callbacks for all outcomes, because a missing one leaves the login hanging. */
    private authCallbacks(
        user: CognitoUser,
        resolve: (result: LoginResult) => void,
        reject: (err: Error) => void,
    ): AuthCallbacks {
        const unsupported = (challenge: string) => () =>
            reject(new Error(`Sign-in requires ${challenge}, which this app does not support`));

        return {
            onSuccess: (session) => {
                this.session = session;
                this.pendingUser = null;
                resolve({ status: 'success' });
            },
            onFailure: reject,
            newPasswordRequired: (_userAttributes, requiredAttributes: string[]) => {
                if (requiredAttributes.length > 0) {
                    reject(new Error(`Sign-in requires additional user attributes (${requiredAttributes.join(', ')}), which this app does not support`));
                    return;
                }
                this.pendingUser = user;
                resolve({ status: 'newPasswordRequired' });
            },
            mfaRequired: unsupported('an SMS code'),
            totpRequired: unsupported('an authenticator app code'),
            mfaSetup: unsupported('setting up multi-factor authentication'),
            selectMFAType: unsupported('choosing a multi-factor method'),
            customChallenge: unsupported('a custom challenge'),
        };
    }

    private async getValidSession(): Promise<CognitoUserSession> {
        if (this.session?.isValid()) return this.session;
        const user = userPool.getCurrentUser();
        if (!user) throw new Error('Not logged in');
        await this.loadSession(user);
        return this.session!;
    }

    private loadSession(user: CognitoUser): Promise<void> {
        return new Promise((resolve, reject) => {
            user.getSession((err: Error | null, session: CognitoUserSession | null) => {
                if (err || !session) return reject(err ?? new Error('No session returned'));
                this.session = session;
                resolve();
            });
        });
    }
}
