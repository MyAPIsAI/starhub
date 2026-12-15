import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, searchForWorkspaceRoot } from "vite";
import react from "@vitejs/plugin-react";
import { configDefaults } from "vitest/config";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, "STARHUB_");
  const apiTarget = env.STARHUB_API_URL?.trim() || "http://127.0.0.1:3000";

  return {
    plugins: [react()],
    server: {
      fs: {
        allow: [
          searchForWorkspaceRoot(import.meta.dirname),
          fileURLToPath(new URL("../plugins/tasks", import.meta.url)),
        ],
      },
      port: 5173,
      strictPort: true,
      proxy: {
        "/api": apiTarget,
        "/v1": apiTarget,
      },
    },
    build: {
      sourcemap: true,
      rollupOptions: {
        output: {
          // Rollup hoists modules shared by manual chunks into whichever
          // chunk claims them first, so object-form chunking let the
          // recharts chunk absorb react-dom, clsx and lodash. Every first
          // visit then downloaded the full chart library. The function
          // form routes shared framework modules into their own chunk so
          // chart pages load recharts (and d3) only when a chart renders.
          manualChunks(id) {
            if (!id.includes("node_modules")) return undefined;
            if (
              /[\\/]node_modules[\\/](react|react-dom|react-is|scheduler|clsx|lodash|react-router|react-router-dom)[\\/]/.test(
                id,
              )
            ) {
              return "framework";
            }
            if (
              /[\\/]node_modules[\\/](recharts|react-smooth|recharts-scale|victory-vendor|internmap|d3-[a-z-]+)[\\/]/.test(
                id,
              )
            ) {
              return "charts";
            }
            if (
              /[\\/]node_modules[\\/](framer-motion|motion-dom|motion-utils)[\\/]/.test(
                id,
              )
            ) {
              return "motion";
            }
            return undefined;
          },
        },
      },
    },
    test: {
      exclude: [...configDefaults.exclude, "test-results/**"],
      coverage: {
        provider: "v8",
        reporter: ["text", "json", "html"],
        include: ["src/**/*.{ts,tsx}"],
        exclude: [
          "src/**/*.test.{ts,tsx}",
          "src/**/*.d.ts",
          "src/main.tsx",
          "src/vite-env.d.ts",
        ],
      },
    },
  };
});
