import { CfnOutput, RemovalPolicy } from 'aws-cdk-lib';
import { Certificate } from 'aws-cdk-lib/aws-certificatemanager';
import { CfnDistribution, Distribution, HttpVersion, OriginAccessIdentity, PriceClass, SecurityPolicyProtocol, SSLMethod, ViewerProtocolPolicy } from 'aws-cdk-lib/aws-cloudfront';
import { S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { CfnRecordSetGroup } from 'aws-cdk-lib/aws-route53';
import { BlockPublicAccess, Bucket } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

interface StaticContentProps {
  domain: string;
  hostedZoneName: string;
  sslCertificateArn: string;
}

const CLOUDFRONT_HOSTED_ZONE_ID = "Z2FDTNDATAQYW2";

export class StaticContentConstruct extends Construct {
  constructor(scope: Construct, id: string, props: StaticContentProps) {
    super(scope, id);

    const staticContentBucket = new Bucket(this, "Bucket", {
      removalPolicy: RemovalPolicy.DESTROY,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      websiteIndexDocument: "index.html"
    });

    const certificate = Certificate.fromCertificateArn(this, "Certificate", props.sslCertificateArn);

    const accessIdentity = new OriginAccessIdentity(this, "AccessIdentity", {
      comment: `Access bucket ${staticContentBucket}`
    });

    const cloudfrontDistribution = new Distribution(this, "CloudFrontDistribution", {
      enabled: true,
      comment: `${props.domain}`,
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessIdentity(staticContentBucket, { originAccessIdentity: accessIdentity }),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS
      },
      defaultRootObject: "index.html",
      enableIpv6: true,
      certificate,
      domainNames: [props.domain],
      minimumProtocolVersion: SecurityPolicyProtocol.TLS_V1_2_2021,
      sslSupportMethod: SSLMethod.SNI,
      priceClass: PriceClass.PRICE_CLASS_100,
      httpVersion: HttpVersion.HTTP2_AND_3,
    });

    // Keep the logical ID of the former CloudFrontWebDistribution to update the distribution instead of replacing it
    (cloudfrontDistribution.node.defaultChild as CfnDistribution).overrideLogicalId("StaticContentCloudFrontDistributionCFDistributionA227CC6F");

    new CfnRecordSetGroup(this, "DnsRecordSet", {
      comment: "DNS entries for S3 Media Player static content",
      hostedZoneName: props.hostedZoneName,
      recordSets: [{
        name: props.domain, type: "A", aliasTarget: {
          dnsName: cloudfrontDistribution.distributionDomainName,
          hostedZoneId: CLOUDFRONT_HOSTED_ZONE_ID
        }
      }, {
        name: props.domain, type: "AAAA", aliasTarget: {
          dnsName: cloudfrontDistribution.distributionDomainName,
          hostedZoneId: CLOUDFRONT_HOSTED_ZONE_ID
        }
      }]
    });

    new CfnOutput(this, "StaticContentBucketName", {
      description: "Static content bucket name",
      value: staticContentBucket.bucketName
    });

    new CfnOutput(this, "CloudFrontDistributionId", {
      description: "CloudFront distribution ID",
      value: cloudfrontDistribution.distributionId
    });
  }
}
