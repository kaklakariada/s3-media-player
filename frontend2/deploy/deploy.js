import { spawnSync } from 'node:child_process';
import { CONFIG } from './deploy-config.js';

// The old frontend lives in the bucket root, so this app is deployed below its own prefix.
const SUBFOLDER = 'v2';

function execAws(args) {
    const environment = { ...process.env, AWS_PAGER: '' };
    const result = spawnSync('aws', args, { stdio: 'inherit', env: environment });
    if (result.status !== 0) {
        console.error(`Command 'aws ${args.slice(0, 2).join(' ')}' failed.`);
        process.exit(1);
    }
}

const bucket = CONFIG.staticWebsiteBucket;
const cloudfrontDistribution = CONFIG.cloudfrontDistributionId;

console.log(`Uploading static content to bucket ${bucket}, folder ${SUBFOLDER}...`);
execAws(['s3', 'sync', 'build', `s3://${bucket}/${SUBFOLDER}/`]);
console.log(`Invalidating cache for Cloudfront distribution ${cloudfrontDistribution}...`);
execAws(['cloudfront', 'create-invalidation', '--distribution-id', cloudfrontDistribution, '--paths', `/${SUBFOLDER}/*`]);
console.log(`Done. Open /${SUBFOLDER}/index.html on your domain.`);
