import { spawnSync } from 'node:child_process';
import { CONFIG } from './deploy-config.js';

// The old frontend lives in the bucket root, so this app is deployed below its own prefix.
const SUBFOLDER = 'v2';

// Vite puts a content hash into the names of the files in assets/, so they never change.
const ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable';
// All other files, e.g. index.html, keep their name, so browsers must revalidate them.
const DEFAULT_CACHE_CONTROL = 'no-cache';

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
// 'cp' instead of 'sync', because 'sync' skips unchanged files and would not update their headers.
// Assets go first, so a new index.html never refers to missing files.
execAws(['s3', 'cp', 'build/assets', `s3://${bucket}/${SUBFOLDER}/assets/`, '--recursive',
    '--cache-control', ASSET_CACHE_CONTROL]);
execAws(['s3', 'cp', 'build', `s3://${bucket}/${SUBFOLDER}/`, '--recursive', '--exclude', 'assets/*',
    '--cache-control', DEFAULT_CACHE_CONTROL]);
console.log(`Invalidating cache for Cloudfront distribution ${cloudfrontDistribution}...`);
execAws(['cloudfront', 'create-invalidation', '--distribution-id', cloudfrontDistribution, '--paths', `/${SUBFOLDER}/*`]);
console.log(`Done. Open /${SUBFOLDER}/index.html on your domain.`);
