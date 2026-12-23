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
    {
      name: "production-module-boundary",
      apply: "build",
      generateBundle(options, bundle, isWrite) {
        if (!isWrite || options.dir !== resolve(import.meta.dirname, "dist")) return
        for (const output of Object.values(bundle)) {
          if (output.type !== "chunk") continue
          for (const id of output.moduleIds) {
            if (/(?:^|\/)tests\//.test(id.replaceAll("\\", "/")))
              this.error(`Test module in ${output.fileName}: ${id}`)
          }
        }
      },
    },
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
