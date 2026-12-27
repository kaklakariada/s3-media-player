import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { Certificate } from 'aws-cdk-lib/aws-certificatemanager';
import { CfnDistribution, Distribution, HeadersFrameOption, HeadersReferrerPolicy, HttpVersion, OriginAccessIdentity, PriceClass, ResponseHeadersPolicy, SecurityPolicyProtocol, SSLMethod, ViewerProtocolPolicy } from 'aws-cdk-lib/aws-cloudfront';
import { S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { CfnRecordSetGroup } from 'aws-cdk-lib/aws-route53';
import { BlockPublicAccess, Bucket } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

interface StaticContentProps {
  domain: string;
  hostedZoneName: string;
  sslCertificateArn: string;
  mediaBucket: string;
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

    const region = Stack.of(this).region;
    const mediaBucketOrigin = `https://${props.mediaBucket}.s3.${region}.amazonaws.com`;
    const cognitoIdpOrigin = `https://cognito-idp.${region}.amazonaws.com`;
    const cognitoIdentityOrigin = `https://cognito-identity.${region}.amazonaws.com`;
    const responseHeadersPolicy = new ResponseHeadersPolicy(this, "ResponseHeadersPolicy", {
      securityHeadersBehavior: {
        contentSecurityPolicy: {
          contentSecurityPolicy: [
            "default-src 'none'",
            "script-src 'self'",
            "style-src 'self'",
            "img-src 'self'",
            `connect-src 'self' ${cognitoIdpOrigin} ${cognitoIdentityOrigin} ${mediaBucketOrigin}`,
            `media-src ${mediaBucketOrigin}`,
            "base-uri 'none'",
            "form-action 'none'",
            "frame-ancestors 'none'"
          ].join('; '),
          override: true
        },
        contentTypeOptions: { override: true },
        frameOptions: {
          frameOption: HeadersFrameOption.DENY,
          override: true
        },
        referrerPolicy: {
          referrerPolicy: HeadersReferrerPolicy.NO_REFERRER,
          override: true
        },
        strictTransportSecurity: {
          accessControlMaxAge: Duration.days(365),
          includeSubdomains: true,
          preload: true,
          override: true
        }
      }
    });

    const cloudfrontDistribution = new Distribution(this, "CloudFrontDistribution", {
      enabled: true,
      comment: `${props.domain}`,
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessIdentity(staticContentBucket, { originAccessIdentity: accessIdentity }),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy
      },
      defaultRootObject: "index.html",
      enableIpv6: true,
      certificate,
      domainNames: [props.domain],
      minimumProtocolVersion: SecurityPolicyProtocol.TLS_V1_2_2025,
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
