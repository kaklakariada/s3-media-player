import { Template } from 'aws-cdk-lib/assertions';
import * as cdk from 'aws-cdk-lib';
import Infrastructure = require('../lib/infrastructure-stack');

function synthesize(): Template {
  const app = new cdk.App({ context: { '@aws-cdk/core:validateAgainstDefaultRules': true } });
  const stack = new Infrastructure.InfrastructureStack(app, 'MyTestStack', {
    domain: "media.example.com",
    hostedZoneName: "example.com",
    sslCertificateArn: "arn:aws:acm:us-east-1:000000000000:certificate/test",
    contactEmailAddress: "admin@example.com",
    mediaBucket: "bucket"
  });
  return Template.fromStack(stack);
}

describe('InfrastructureStack', () => {
  let template: Template;

  beforeAll(() => {
    template = synthesize();
  });

  test('applies the password policy', () => {
    const userPools = template.findResources('AWS::Cognito::UserPool', {
      Properties: {
        Policies: {
          PasswordPolicy: {
            MinimumLength: 12,
            RequireLowercase: true,
            RequireNumbers: false,
            RequireSymbols: true,
            RequireUppercase: true
          }
        }
      }
    });
    expect(Object.keys(userPools)).toHaveLength(1);
  });

  test('revokes refresh tokens on sign-out', () => {
    const clients = template.findResources('AWS::Cognito::UserPoolClient', {
      Properties: { EnableTokenRevocation: true }
    });
    expect(Object.keys(clients)).toHaveLength(1);
  });
});
