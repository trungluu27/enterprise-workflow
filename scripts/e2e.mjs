import { spawnSync } from 'node:child_process';

const r = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', ...process.argv.slice(2)], { cwd: 'e2e', stdio: 'inherit' });
process.exit(r.status ?? 1);
