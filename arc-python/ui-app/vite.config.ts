import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Built into ARC's Python package and served by the ARC service at /ui.
// No inlined assets: everything is a same-origin file, so the strict CSP
// (no inline or remote scripts, styles or fonts) keeps working.
export default defineConfig({
  base: "/ui/",
  plugins: [react()],
  build: {
    outDir: "../arc_agent/ui",
    emptyOutDir: true,
    assetsDir: "assets",
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    sourcemap: false,
    modulePreload: { polyfill: false },
  },
  server: { port: 5199, strictPort: true },
});
