import { resolve } from "path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { copyFileSync, mkdirSync } from "fs";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "copy-html",
      closeBundle() {
        mkdirSync(resolve(__dirname, "dist"), { recursive: true });
        copyFileSync(resolve(__dirname, "src/index.html"), resolve(__dirname, "dist/index.html"));
      },
    },
  ],
  build: {
    outDir: "dist",
    lib: {
      entry: resolve(__dirname, "src/main.ts"),
      name: "FigmaMCPPlugin",
      formats: ["iife"],
      fileName: "code",
    },
    copyPublicDir: false,
    minify: true,
  },
  resolve: {
    alias: {
      "@figma/plugin-typings": resolve(__dirname, "node_modules/@figma/plugin-typings"),
    },
  },
});
