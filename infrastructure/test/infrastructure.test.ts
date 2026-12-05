import { Template } from 'aws-cdk-lib/assertions';
import * as cdk from 'aws-cdk-lib';
import Infrastructure = require('../lib/infrastructure-stack');

test('Empty Stack', () => {
  const app = new cdk.App();
  // WHEN
  const stack = new Infrastructure.InfrastructureStack(app, 'MyTestStack', {
    domain: "domain",
    hostedZoneName: "hostedZone",
    sslCertificateArn: "sslCert",
    contactEmailAddress: "email",
    mediaBucket: "bucket"
  });
  // THEN
  Template.fromStack(stack).templateMatches({
    "Resources": {}
  });
});
