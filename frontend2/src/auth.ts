import { Amplify } from 'aws-amplify';
import { confirmSignIn, fetchAuthSession, signIn, signOut, type SignInOutput } from 'aws-amplify/auth';
import { fromCognitoIdentityPool } from '@aws-sdk/credential-provider-cognito-identity';
import config from './config';

type CredentialProvider = ReturnType<typeof fromCognitoIdentityPool>;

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

/**
 * Wraps Cognito User Pool authentication and Identity Pool credential exchange.
 *
 * Flow:
 *   1. login()           → authenticates against the User Pool. Amplify stores
 *      the tokens. Users with a temporary password must call
 *      completeNewPassword() first.
 *   2. getCredentials()  → exchanges the current ID token for temporary AWS
 *                          credentials via the Identity Pool
 *   3. The credential provider is cached by ID token. When Amplify refreshes
 *      the tokens (via the refresh token), a new provider is created with the
 *      updated token so Identity Pool credentials stay current.
 */
export class AuthService {
    private cachedIdToken: string | null = null;
    private credProvider: CredentialProvider | null = null;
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
        this.cachedIdToken = null;
        this.credProvider = null;
        this.signingOut = this.signingOut.then(() => signOut());
        return this.signingOut;
    }

    /**
     * Restores an existing session from local storage.
     * Throws if no user / valid session is found. Call on app startup.
     */
    async restoreSession(): Promise<void> {
        await this.getIdToken();
    }

    /**
     * Returns temporary AWS credentials derived from the current Cognito session.
     * Caches the Identity Pool credential provider; recreates it when the
     * Cognito ID token has been refreshed.
     */
    async getCredentials(): Promise<Awaited<ReturnType<CredentialProvider>>> {
        const idToken = await this.getIdToken();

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
        if (!tokens?.idToken) throw new Error('Not logged in');
        return tokens.idToken.toString();
    }
}
