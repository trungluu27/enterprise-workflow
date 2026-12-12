/** @type {import('next').NextConfig} */
export default {
  output: 'standalone',
  outputFileTracingRoot: new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
  transpilePackages: ['@ew/engine', '@ew/contracts'],
  poweredByHeader: false,
  agentRules: false,
  devIndicators: false,
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'same-origin' },
      ],
    },
  ],
};
