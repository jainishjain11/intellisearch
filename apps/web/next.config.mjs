/** @type {import('next').NextConfig} */
const nextConfig = { devIndicators: false };

if (process.env.VERCEL_ENV === "production") {
  const configuredUrl = process.env.NEXT_PUBLIC_API_URL;
  if (!configuredUrl || new URL(configuredUrl).origin !== configuredUrl || !configuredUrl.startsWith("https://")) {
    throw new Error("Set NEXT_PUBLIC_API_URL to the HTTPS origin of the production gateway.");
  }
}

export default nextConfig;
