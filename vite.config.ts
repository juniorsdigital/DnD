import { defineConfig } from "vite";

// base: "./" so the build runs from any static host path (GitHub Pages, itch.io, a subfolder).
export default defineConfig({
  base: "./",
  test: { include: ["tests/**/*.test.ts"] },
} as never);
