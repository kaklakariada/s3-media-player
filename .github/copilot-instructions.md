# s3-media-player — Project Guidelines

Vanilla TypeScript SPA that streams MP3s from an S3 bucket. Authentication via AWS Cognito; infrastructure deployed with AWS CDK (TypeScript).

## Architecture

Two independent workspaces:

| Folder | Purpose |
|--------|---------|
| `frontend2/` | Vanilla TypeScript SPA (Vite, no UI framework), AWS SDK v3, TypeScript 7 (TypeScript 6 API for ESLint) |
| `infrastructure/` | AWS CDK v2 stack (TypeScript): Cognito, CloudFront, S3 policy grants |

### Frontend layers

No framework, no state manager — vanilla DOM only. Services are plain classes instantiated once in `main.ts`.

- **`src/config.ts`** — reads `frontend-config.ts`, exports typed `AppConfig`
- **`src/auth.ts`** — `CognitoAuth`: login, logout, session restore, dynamic credential provider
- **`src/s3.ts`** — `S3Browser`: `list(prefix)`, `presignUrl(key)`
- **`src/player.ts`** — `AudioPlayer`: play-by-S3-key, pause/resume/stop, background URL refresh
- **`src/app.ts`** — `App`: full DOM-based UI (login form, breadcrumb file browser, player bar)
- **`src/main.ts`** — entry point; wires services, mounts `App`

**Presigned URL refresh:** `AudioPlayer` presigns with 1-hour expiry, schedules a background refresh 5 min before expiry, swaps `audio.src`, restores `currentTime`, resumes playback, and re-arms the timer — supporting arbitrarily long sessions.

### Infrastructure conventions

- Each AWS concern is its own `Construct` subclass (`CognitoAuthConstruct`, `StaticContentConstruct`)
- Construct props as explicit interfaces, never inline
- Uses CDK L1 (`Cfn*`) constructs for Cognito
- `InfrastructureStack` wires constructs together and grants IAM permissions

## Build and Test

### Frontend (`cd frontend2`)

```bash
npm run dev        # Vite dev server at http://localhost:5173
npm run lint       # ESLint (run automatically by build)
npm test           # Vitest unit tests (single run)
npm run test:watch # Vitest in watch mode
npm run build      # lint + typecheck + Vite production build → build/
npm run preview    # preview the production build locally
```

Unit tests live in `src/*.test.ts` and use Vitest. TypeScript strict mode enforced via `npm run typecheck` in the build step.

### Infrastructure (`cd infrastructure`)

```bash
npm run build      # compile TypeScript
npm test           # Jest CDK snapshot tests
npm run cdk -- deploy   # deploy to AWS (requires AWS credentials)
npm run cdk -- diff     # preview changes
```

## Required local files (not in repo)

These must be created before building/deploying:

- **`infrastructure/infrastructure-config.ts`** — AWS account/region config. See [README.md](../README.md) for the template.
- **`frontend2/src/frontend-config.ts`** — Copy from `frontend2/frontend-config.example.ts` and fill in CDK outputs. Deploy infrastructure first.

## Key conventions

- **TypeScript strict mode** is on
- Services are instantiated once in `main.ts`
- **`frontend2`** uses AWS SDK v3 only — do not import from `aws-sdk` (v2)
- **`frontend2` credential flow**: `CognitoAuth.getCredentials()` is passed as a dynamic provider to `S3Client`; the SDK calls it per request — do not cache credentials manually
