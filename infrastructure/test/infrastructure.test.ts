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
    expect(() => template.hasResourceProperties('AWS::Cognito::UserPool', {
      Policies: {
        PasswordPolicy: {
          MinimumLength: 12,
          RequireLowercase: true,
          RequireNumbers: false,
          RequireSymbols: true,
          RequireUppercase: true
        }
      }
    })).not.toThrow();
  });

  test('revokes refresh tokens on sign-out', () => {
    expect(() => template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      EnableTokenRevocation: true
    })).not.toThrow();
  });
});
