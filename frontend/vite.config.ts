import { resolve } from "node:path"
import { defineConfig } from "vite"

// https://vite.dev/config/
export default defineConfig({
  build: { assetsInlineLimit: 0, license: { fileName: "notices.txt" } },
  plugins: [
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
  ],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
})
