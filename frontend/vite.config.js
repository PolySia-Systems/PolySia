import {defineConfig} from "vite";
import tailwindcss from "@tailwindcss/vite";
import {fileURLToPath} from "node:url";

export default defineConfig({
  // Preload lazy dependencies beside the entry served under /ui/. Development stays at /.
  base: "./",
  plugins: [tailwindcss()],
  resolve: {alias: {"@": fileURLToPath(new URL("./src", import.meta.url))}},
  build: {
    license: {fileName: "third-party-notices.md"},
    rolldownOptions: {
      input: "src/workspace.tsx",
      output: {entryFileNames: "workspace-[hash].js", chunkFileNames:"chunk-[hash].js", assetFileNames: "workspace-[hash][extname]"},
    },
    cssCodeSplit: false,
  },
});
