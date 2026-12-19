import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { viteStaticCopy } from "vite-plugin-static-copy";
import { readFileSync } from "node:fs";
import { buildInfo } from "./scripts/build-info.mjs";

const info = buildInfo();
const polyfills = readFileSync("src/web/polyfills.js", "utf8");

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(info.version), __APP_COMMIT__: JSON.stringify(info.commit) },
  plugins: [
    react(),
    tailwindcss(),
    cloudflare(),
    // foliate-js loads these at runtime relative to its chunk URL (/assets/...), Vite can't see them.
    // `stripBase` flattens the source path so files land at /assets/vendor/pdfjs/<file>.
    viteStaticCopy({
      targets: [
        // the PDF worker runs in its own world, so it gets the polyfills put in front of it (older TVs lack e.g. Uint8Array.toHex)
        { src: "vendor/foliate-js/vendor/pdfjs/pdf.worker.mjs", dest: "assets/vendor/pdfjs", rename: { stripBase: true }, transform: (content: string) => `${polyfills}\n${content}` },
        {
          src: [
            "vendor/foliate-js/vendor/pdfjs/text_layer_builder.css",
            "vendor/foliate-js/vendor/pdfjs/annotation_layer_builder.css",
          ],
          dest: "assets/vendor/pdfjs",
          rename: { stripBase: true },
        },
        // fonts + character maps: needed by PDFs that don't embed their fonts (and CJK text)
        { src: "vendor/foliate-js/vendor/pdfjs/cmaps/*", dest: "assets/vendor/pdfjs/cmaps", rename: { stripBase: true } },
        { src: "vendor/foliate-js/vendor/pdfjs/standard_fonts/*", dest: "assets/vendor/pdfjs/standard_fonts", rename: { stripBase: true } },
        // image decoders (JPEG 2000, JBIG2, colour profiles) that scanned PDFs rely on
        { src: "vendor/foliate-js/vendor/pdfjs/wasm/*", dest: "assets/vendor/pdfjs/wasm", rename: { stripBase: true } },
      ],
    }),
  ],
  build: { target: "esnext" }, // foliate-js uses top-level await
  esbuild: { target: "esnext" },
  optimizeDeps: { esbuildOptions: { target: "esnext" } },
});
