import type { NextConfig } from "next";

const config: NextConfig = {
  distDir: process.env.ODISHA_FRONTEND_DIST_DIR ?? ".next",
  async rewrites() {
    const backend = (process.env.BACKEND_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "");
    return [{ source: "/api/:path*", destination: backend + "/:path*" }];
  },
};

export default config;
