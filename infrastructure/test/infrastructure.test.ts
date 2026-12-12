import { Template } from 'aws-cdk-lib/assertions';
import * as cdk from 'aws-cdk-lib';
import Infrastructure = require('../lib/infrastructure-stack');

function synthesize(): Template {
  const app = new cdk.App();
  const stack = new Infrastructure.InfrastructureStack(app, 'MyTestStack', {
    domain: "domain",
    hostedZoneName: "hostedZone",
    sslCertificateArn: "arn:aws:acm:us-east-1:000000000000:certificate/test",
    contactEmailAddress: "email",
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
