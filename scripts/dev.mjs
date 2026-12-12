// Chạy cả ba service và web cùng lúc, tự khởi động lại khi sửa code.
import { spawn } from 'node:child_process';

process.loadEnvFile('.env');
const node = process.execPath;
const tsx = 'node_modules/tsx/dist/cli.mjs';
const jobs = [
  ...[['identity', 4101], ['workflow', 4102], ['worker', 4103]].map(([name, port]) => ({
    name, env: { PORT: String(port) }, args: [tsx, 'watch', `services/${name}/src/main.ts`], cwd: '.',
  })),
  { name: 'web', env: {}, args: ['node_modules/next/dist/bin/next', 'dev', '-p', '4000'], cwd: 'apps/web' },
];
const children = jobs.map(({ name, env, args, cwd }) => {
  const p = spawn(node, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => process.stdout.write(String(d).replace(/^(?=.)/gm, `${name.padEnd(8)} │ `)));
  p.on('exit', (code) => console.log(`${name.padEnd(8)} │ dừng (${code})`));
  return p;
});
const stop = () => {
  children.forEach((p) => p.kill());
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
