import {defineConfig} from "vite";
import tailwindcss from "@tailwindcss/vite";
import {fileURLToPath} from "node:url";

export default defineConfig({
  plugins: [tailwindcss()],
  resolve: {alias: {"@": fileURLToPath(new URL("./src", import.meta.url))}},
  build: {
    rolldownOptions: {
      input: "src/workspace.tsx",
      output: {entryFileNames: "workspace-[hash].js", assetFileNames: "workspace-[hash][extname]"},
    },
    cssCodeSplit: false,
  },
});
