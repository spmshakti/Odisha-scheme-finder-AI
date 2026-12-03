import type { NextConfig } from "next";

const config: NextConfig = {
  distDir: process.env.ODISHA_FRONTEND_DIST_DIR ?? ".next",
  async rewrites() {
    const backend = URL.parse(process.env.BACKEND_URL?.trim() ?? "http://127.0.0.1:8000");
    if (!backend || !["http:", "https:"].includes(backend.protocol) ||
        backend.pathname !== "/" || backend.search || backend.hash || backend.username || backend.password) {
      throw new Error("BACKEND_URL must be a full HTTP(S) origin, without a path, query, or credentials.");
    }
    return [{ source: "/api/:path*", destination: backend.origin + "/:path*" }];
  },
};

export default config;
