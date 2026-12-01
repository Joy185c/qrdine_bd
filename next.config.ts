import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "pg", "bcryptjs", "qrcode", "nodemailer"],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
