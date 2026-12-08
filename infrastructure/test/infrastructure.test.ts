import { Template } from 'aws-cdk-lib/assertions';
import * as cdk from 'aws-cdk-lib';
import Infrastructure = require('../lib/infrastructure-stack');

function createStack() {
  const app = new cdk.App();
  return new Infrastructure.InfrastructureStack(app, 'MyTestStack', {
    domain: "domain",
    hostedZoneName: "hostedZone",
    sslCertificateArn: "arn:aws:acm:us-east-1:000000000000:certificate/test",
    contactEmailAddress: "email",
    mediaBucket: "bucket"
  });
}

test('Token revocation is enabled', () => {
  Template.fromStack(createStack()).hasResourceProperties('AWS::Cognito::UserPoolClient', {
    EnableTokenRevocation: true
  });
});

test('Empty Stack', () => {
  // WHEN
  const stack = createStack();
  // THEN
  Template.fromStack(stack).templateMatches({
    "Resources": {}
  });
});
