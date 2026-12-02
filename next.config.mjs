/** @type {import('next').NextConfig} */
const nextConfig = {
  // Produces .next/standalone — a self-contained server bundle for Docker.
  output: 'standalone',
  experimental: {
    // Runs src/instrumentation.ts at server start: warms the default report data (src/lib/warmup.ts).
    instrumentationHook: true,
  },
};

export default nextConfig;
