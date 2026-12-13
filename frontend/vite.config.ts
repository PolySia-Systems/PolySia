import { applyAppearance } from "./src/platform/preferences/appearance.ts"
import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// https://vite.dev/config/
export default defineConfig({
  build: { assetsInlineLimit: 0, license: { fileName: "notices.txt" } },
  server: { fs: { allow: [".", "../brand"] } },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "initial-appearance",
      transformIndexHtml() {
        return [
          {
            tag: "script",
            injectTo: "head-prepend",
            children: "(" + applyAppearance.toString() + ")()",
          },
        ]
      },
    },
  ],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
})
