import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const contentSecurityPolicy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "worker-src 'self' blob:", "img-src 'self' data:", "font-src 'self'", "connect-src 'none'", "base-uri 'none'", "form-action 'none'",
].join("; ");

export default defineConfig({
  base: "./",
  plugins: [{
    name: "dashboard-static-policy",
    apply: "build",
    transformIndexHtml: {
      order: "pre",
      handler: () => [{
        tag: "meta",
        attrs: { "http-equiv": "Content-Security-Policy", content: contentSecurityPolicy },
        injectTo: "head-prepend",
      }],
    },
  }],
  build: { rolldownOptions: { input: [local("./index.html"), local("./analysis-spike.html")] } },
  server: {
    fs: { allow: [local("."), local("../src"), local("../fixtures/contracts"), local("../docs/examples/reports")] },
  },
});
