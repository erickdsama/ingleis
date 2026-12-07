// Builds the landing into dist/: bundles the three.js hero (only the parts it uses) and copies the
// page, its images and the install files, so https://<pages>/install.sh works as a short URL too.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist");
await build({
  entryPoints: ["src/hero.js"],
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2020",
  outfile: "dist/hero.js",
});
cpSync("index.html", "dist/index.html");
cpSync("img", "dist/img", { recursive: true });
for (const f of ["install.sh", "docker-compose.yml", "env.example"]) cpSync(`../deploy/${f}`, `dist/${f}`);
