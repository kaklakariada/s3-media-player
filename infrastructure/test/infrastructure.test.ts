import { Template } from 'aws-cdk-lib/assertions';
import * as cdk from 'aws-cdk-lib';
import Infrastructure = require('../lib/infrastructure-stack');

test('Empty Stack', () => {
  const app = new cdk.App();
  // WHEN
  const stack = new Infrastructure.InfrastructureStack(app, 'MyTestStack', {
    domain: "domain",
    hostedZoneName: "hostedZone",
    sslCertificateArn: "arn:aws:acm:us-east-1:000000000000:certificate/test",
    contactEmailAddress: "email",
    mediaBucket: "bucket"
  });
  // THEN
  Template.fromStack(stack).templateMatches({
    "Resources": {}
  });
});
