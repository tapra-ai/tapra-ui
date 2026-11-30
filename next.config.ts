import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // This app lives inside the tapra-website repo but is its own project:
  // pin the workspace root so Turbopack never compiles the parent's src/.
  turbopack: {
    root: import.meta.dirname
  },
  // The registry JSONs under /public/r are served with permissive CORS so the
  // shadcn CLI and LLM tooling can fetch them from anywhere.
  async headers() {
    return [
      {
        source: '/r/:path*',
        headers: [{ key: 'Access-Control-Allow-Origin', value: '*' }]
      }
    ];
  }
};

export default nextConfig;
