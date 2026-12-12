# s3-media-player
Play music stored in an S3 bucket

[![Build](https://github.com/kaklakariada/s3-media-player/workflows/Build/badge.svg)](https://github.com/kaklakariada/s3-media-player/actions?query=workflow%3ABuild)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=kaklakariada_s3-media-player&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=kaklakariada_s3-media-player&organization=kaklakariada-github)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=kaklakariada_s3-media-player&metric=coverage)](https://sonarcloud.io/summary/new_code?id=kaklakariada_s3-media-player&organization=kaklakariada-github)

## Architecture

S3 Media Player uses the following technologies:

* Authentication and Authorization: Cognito
* Static web content: Cloudfront and S3
* Frontend: React and AWS Amplify (`frontend/`), or minimal vanilla TypeScript + Vite (`frontend2/`)
* Media Storage: S3
* Deployment: CloudFormation / CDK

## Deployment to AWS

### Preconitions

To deploy this in your AWS account you will need the following:

* A region where you want to deploy, e.g. `eu-west-1`
* An S3 bucket containing `*.mp3` files, e.g. `my-media-bucket`
* A Route53 hosted zone, e.g. `example.com.`
* A subdomain of `example.com` you want to use for the web app, e.g. `media.example.com`
* An ACM certificate for `media.example.com` or `*.example.com` in `us-east-1` and its ARN `arn:aws:acm:us-east-1:000000000000:certificate/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`

On your local machine you will need the following:

* [Node.js](https://nodejs.org/en/) 26.x
* [AWS Command line interface](https://aws.amazon.com/cli/)
* Configure AWS credentials for the AWS CLI by calling `aws configure`

### Configure infrastructure

Create file `infrastructure/infrastructure-config.ts` based on the following template and fill in your configuration:

```typescript
import { InfrastructureConfig } from "./lib/infrastructure-config-interface";

export const CONFIG: InfrastructureConfig = {
    stackName: "s3-media-player",
    region: "eu-west-1",
    domain: "media.example.com",
    hostedZoneName: "example.com.",
    sslCertificateArn: "arn:aws:acm:us-east-1:000000000000:certificate/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
    contactEmailAddress: "admin@example.com",
    mediaBucket: "my-media-bucket"
};
```

#### Setup bucket CORS configuration

The web app reads the media bucket from the browser, so the bucket needs a CORS configuration that allows the origins of the app:

* `https://media.example.com`: the deployed app, use your `domain`
* `http://localhost:5173`: local development of `frontend2`
* `http://localhost:3000`: local development of `frontend`

Remove the origins that you don't need. Then apply the configuration with the following command. It replaces any existing CORS configuration of the bucket.

```sh
aws s3api put-bucket-cors --bucket my-media-bucket --cors-configuration '{
  "CORSRules": [
    {
      "AllowedOrigins": ["https://media.example.com", "http://localhost:5173", "http://localhost:3000"],
      "AllowedHeaders": ["*"],
      "AllowedMethods": ["GET"],
      "MaxAgeSeconds": 3000
    }
  ]
}'
```

### Deploy infrastructure

```sh
cd infrastructure
npm run cdk deploy
```

This command will take up to 30 minutes. At the end it will output information you need for configuring the frontend in the next step.

### Configure frontend

Create file `frontend/src/frontend-config.ts` based on the following template and fill in the values for your deployed stack:

```typescript
import { FrontendConfig } from "./environment";

export const CONFIG: FrontendConfig = {
    region: "eu-west-1",
    cognitoIdentityPoolId: "eu-west-1:xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
    cognitoUserPoolId: "eu-west-1_xxxxxxxxx",
    cognitoUserPoolWebClientId: "xxxxxxxxxxxxxxxxxxxxxxxxxx",
    mediaBucket: "my-media-bucket"
};
```

Create file `frontend/deploy/deploy-config.js` based on the following template and fill in the values for your deployed stack:

```javascript
exports.CONFIG = {
    staticWebsiteBucket: 'media-staticcontentbucketxxxxxxxxxxxxxxxxxxxxxx',
    cloudfrontDistributionId: 'XXXXXXXXXXXXXX'
}
```

### Deploy frontend

```sh
cd frontend
npm run deploy
```

### Configure and deploy frontend2 (optional)

`frontend2` is a minimal rewrite without React and Amplify UI. It is deployed to the folder `v2/` of the same static website bucket, next to the frontend above, so both can be used in parallel.

Create file `frontend2/src/frontend-config.ts` with the same values as `frontend/src/frontend-config.ts`:

```typescript
import { FrontendConfig } from "./environment";

export const CONFIG: FrontendConfig = {
    region: "eu-west-1",
    cognitoIdentityPoolId: "eu-west-1:xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
    cognitoUserPoolId: "eu-west-1_xxxxxxxxx",
    cognitoUserPoolWebClientId: "xxxxxxxxxxxxxxxxxxxxxxxxxx",
    mediaBucket: "my-media-bucket"
};
```

Create file `frontend2/deploy/deploy-config.js`. Unlike the one of `frontend`, it is an ES module:

```javascript
export const CONFIG = {
    staticWebsiteBucket: 'media-staticcontentbucketxxxxxxxxxxxxxxxxxxxxxx',
    cloudfrontDistributionId: 'XXXXXXXXXXXXXX'
}
```

Then deploy it and open `https://<your domain>/v2/index.html`. The URL must include `index.html`:

```sh
cd frontend2
npm install
npm run deploy
```

The media bucket needs the CORS configuration from above, with the domain of the app as an allowed origin.

### Configure backend

#### Create Cognito users

Go to the AWS Cognito console and create users for your new web app. Don't forget to add them to group `Users`.

## Development

### Frontend

Run local frontend during development:

```sh
cd frontend
npm start
```

### Frontend2 (minimal rewrite)

```sh
cd frontend2
npx playwright install chromium firefox   # browsers for the tests, once per machine
npm run dev      # Vite dev server at http://localhost:5173
npm test         # run the tests in Chromium and Firefox
npm run build    # lint + type-check + production build
```

See [`frontend2/README.md`](frontend2/README.md) for setup and architecture details.

### Upgrade dependencies in `package.json`

```sh
npx npm-check-updates -u && npm install
```

### Managing configuration in a private branch

This project requires some configuration files with deployment specific information, e.g. domain names that should not be stored in a public git repository. That's why these files are added to `.gitignore`. If you want to still keep your configuration under version control you can do so in a private branch (e.g. `private-main`) that you could push to a private repository only.

When switching from `private-main` to the public `main` branch, git will delete the configuration files. To restore them you can use the following command:

```sh
git show private-main:frontend/deploy/deploy-config.js > frontend/deploy/deploy-config.js \
  && git show private-main:frontend/src/frontend-config.ts > frontend/src/frontend-config.ts \
  && git show private-main:frontend2/deploy/deploy-config.js > frontend2/deploy/deploy-config.js \
  && git show private-main:frontend2/src/frontend-config.ts > frontend2/src/frontend-config.ts \
  && git show private-main:infrastructure/infrastructure-config.ts > infrastructure/infrastructure-config.ts
```

### Troubleshooting

#### Building frontend fails because `./frontend-config` is not found

```.\src\environment.ts
Cannot find file './frontend-config' in '.\src'.
```

Create `frontend/src/frontend-config.ts` as described above.

#### Creating a new account does not work.

Creating an account on the login page fails with message `SignUp is not permitted for this user pool`.

Registering of new users is deactivated for the Cognito user pool. You can change this by setting `allowAdminCreateUserOnly` to `false` in `cognito.ts`.
