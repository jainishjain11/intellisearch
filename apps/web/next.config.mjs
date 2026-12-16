/** @type {import('next').NextConfig} */
const upstream = process.env.API_PROXY_ORIGIN;
const nextConfig = {
  devIndicators: false,
  ...(upstream ? { env: { NEXT_PUBLIC_API_URL: "", NEXT_PUBLIC_UPLOAD_ORIGIN: upstream } } : {}),
  async rewrites() {
    return upstream ? [
      { source: "/api/:path*", destination: `${upstream}/api/:path*` },
      { source: "/health", destination: `${upstream}/health` },
    ] : [];
  },
};

if (upstream && (new URL(upstream).origin !== upstream || !upstream.startsWith("https://"))) {
  throw new Error("API_PROXY_ORIGIN must be an HTTPS origin without a trailing slash.");
}

if (process.env.VERCEL_ENV === "production" && !upstream) {
  const configuredUrl = process.env.NEXT_PUBLIC_API_URL;
  if (!configuredUrl || new URL(configuredUrl).origin !== configuredUrl || !configuredUrl.startsWith("https://")) {
    throw new Error("Set NEXT_PUBLIC_API_URL to the HTTPS origin of the production gateway.");
  }
}

export default nextConfig;
