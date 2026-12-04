import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  // Type errors are caught by `pnpm --filter @cleanhour/web typecheck` (tsc), run as its own check.
  typescript: { ignoreBuildErrors: true },
  // The pnpm workspace root (two levels up), so Turbopack finds the hoisted packages.
  turbopack: { root: path.resolve(process.cwd(), "../..") },
  poweredByHeader: false,
};

export default config;
