import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';

const dirs = ['.', ...['packages', 'services', 'apps'].flatMap((d) => readdirSync(d).map((n) => `${d}/${n}`)), 'e2e'];
let failed = false;
for (const dir of dirs.filter((d) => existsSync(`${d}/tsconfig.json`))) {
  const r = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', dir], { stdio: 'inherit' });
  console.log(`${r.status ? '✗' : '✓'} ${dir}`);
  failed ||= r.status !== 0;
}
process.exit(failed ? 1 : 0);
