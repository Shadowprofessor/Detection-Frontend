/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.railway.app",
      },
      {
        protocol: "http",
        hostname: "localhost",
      },
      {
        protocol: "http",
        hostname: "10.*",
      },
    ],
  },
  /*
   * IMPORTANT: The /stream URL goes DIRECTLY to the backend from the browser.
   * Vercel does NOT proxy it — serverless functions have a 10s timeout.
   * MJPEG is an infinite stream — it would time out immediately.
   * Only small API calls (/events, /stats, /cmd/*) are proxied via rewrites.
   */
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${process.env.BACKEND_URL || "http://localhost:5000"}/:path*`,
      },
    ];
  },
};

module.exports = nextConfig;
