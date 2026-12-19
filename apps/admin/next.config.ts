import type { NextConfig } from "next";
const api = process.env.API_INTERNAL_URL ?? "http://localhost:4000";
// 浏览器只访问本站域名,/api、/admin-api、/media、/static 由 Next 转发给业务 API(同域 cookie 更安全)
const config: NextConfig = {
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${api}/api/:path*` },
      { source: "/admin-api/:path*", destination: `${api}/admin-api/:path*` },
      { source: "/media/:path*", destination: `${api}/media/:path*` },
      { source: "/static/:path*", destination: `${api}/static/:path*` },
    ];
  },
  poweredByHeader: false,
};
export default config;
