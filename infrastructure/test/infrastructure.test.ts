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

  test('adds security headers and a CSP to the static content distribution', () => {
    const policies = template.findResources('AWS::CloudFront::ResponseHeadersPolicy');
    expect(Object.keys(policies)).toHaveLength(1);

    const policy = JSON.stringify(Object.values(policies)[0]);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("style-src 'self'");
    expect(policy).toContain("img-src 'self'");
    expect(policy).toContain("https://cognito-idp.");
    expect(policy).toContain("https://cognito-identity.");
    expect(policy).toContain("https://bucket.s3.");
    expect(policy).toContain('ContentTypeOptions');
    expect(policy).toContain('FrameOptions');
    expect(policy).toContain('ReferrerPolicy');
    expect(policy).toContain('StrictTransportSecurity');

    const distributions = template.findResources('AWS::CloudFront::Distribution');
    expect(Object.keys(distributions)).toHaveLength(1);
    const distribution = Object.values(distributions)[0]!;
    expect(distribution['Properties']['DistributionConfig']['DefaultCacheBehavior']['ResponseHeadersPolicyId']).toEqual({
      Ref: Object.keys(policies)[0]
    });
  });

});
