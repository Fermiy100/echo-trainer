import type { NextConfig } from "next";

const nextConfig: NextConfig = {};

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self)" },
];

const configWithHeaders: NextConfig = {
  ...nextConfig,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default configWithHeaders;
