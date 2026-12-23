// Vino·Diary 빌드 — `npm install` 뒤 `npm run build`
// src/ 를 고치고 이 스크립트를 돌리면 레포 루트의 index.html · sw.js · assets/ 가 새로 만들어진다.
// (GitHub Pages는 레포 루트를 그대로 서빙하므로 만들어진 파일도 함께 커밋한다)
import { build, transform } from "esbuild";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const R = (p) => path.join(import.meta.dirname, p);
const read = (p) => fs.readFileSync(R(p), "utf8");
const hash = (b) => createHash("sha256").update(b).digest("hex").slice(0, 10);

const version = /const APP_VERSION = "([^"]+)"/.exec(read("src/version.js"))[1];
fs.mkdirSync(R("assets"), { recursive: true });

// 직전 배포본(마지막 커밋)이 쓰던 파일은 한 세대 남긴다 — 브라우저에 잠깐 남은 옛 index.html이 찾을 수 있게
let prevHtml = "";
try { prevHtml = execFileSync("git", ["show", "HEAD:index.html"], { cwd: import.meta.dirname, encoding: "utf8", maxBuffer: 1e8, stdio: ["ignore", "pipe", "ignore"] }); } catch {}
const keep = new Set([...prevHtml.matchAll(/assets\/((?:app|vendor)-[0-9a-f]+\.js)/g)].map((m) => m[1]));

// 1) React(자주 안 바뀜)는 따로 묶어 업데이트 때 다시 받지 않게 한다
const vendor = fs.readFileSync(R("node_modules/react/umd/react.production.min.js"), "utf8") + "\n" +
  fs.readFileSync(R("node_modules/react-dom/umd/react-dom.production.min.js"), "utf8");
const vendorName = `vendor-${hash(vendor)}.js`;
fs.writeFileSync(R("assets/" + vendorName), vendor);

// 2) 앱 — JSX를 미리 변환·압축. __BUILD__는 내용이 정해진 뒤 채운다
const out = await build({
  entryPoints: [R("src/app.jsx")], bundle: true, write: false, minify: true, format: "iife",
  jsx: "transform", target: ["chrome90", "safari14"], charset: "utf8", legalComments: "none", logLevel: "warning",
});
const css = (await transform(read("src/style.css"), { loader: "css", minify: true, charset: "utf8" })).code.trim();
const tpl = read("src/index.html");
let appJs = out.outputFiles[0].text;
const buildId = version + "-" + hash(appJs + css + tpl + vendor);
appJs = appJs.replaceAll("__BUILD__", buildId);
const appName = `app-${hash(appJs)}.js`;
fs.writeFileSync(R("assets/" + appName), appJs);

// 3) 지도(Leaflet)는 처음 지도를 열 때만 불러온다
for (const f of ["leaflet.js", "leaflet.css"])
  fs.writeFileSync(R("assets/" + f), read("node_modules/leaflet/dist/" + f).replace(/\n?\/[/*]# sourceMappingURL=.*$/m, ""));

// 4) index.html
const html = tpl.replaceAll("__VERSION__", version).replaceAll("__BUILD__", buildId)
  .replace("__APP__", "assets/" + appName).replace("__VENDOR__", "assets/" + vendorName)
  .replace("/*__CSS__*/", () => css);
fs.writeFileSync(R("index.html"), html);

// 5) 서비스워커 — 이번 배포본의 파일 목록을 통째로 담아 둔다
const fonts = fs.existsSync(R("assets/fonts")) ? fs.readdirSync(R("assets/fonts")).filter((f) => f.endsWith(".woff2")).map((f) => "./assets/fonts/" + f) : [];
const core = ["./index.html", "./assets/" + vendorName, "./assets/" + appName, ...fonts];
const extra = ["./manifest.json", "./assets/icon-w192.png", "./assets/icon-w512.png", "./assets/leaflet.js", "./assets/leaflet.css"];
fs.writeFileSync(R("sw.js"), read("src/sw.js").replace("__BUILD__", buildId)
  .replace("__CORE__", JSON.stringify(core)).replace("__EXTRA__", JSON.stringify(extra)));

keep.add(appName); keep.add(vendorName);
for (const f of fs.readdirSync(R("assets"))) if (/^(app|vendor)-[0-9a-f]+\.js$/.test(f) && !keep.has(f)) fs.unlinkSync(R("assets/" + f));
const kb = (n) => (n / 1024).toFixed(0) + "KB";
console.log(`${version}  build ${buildId}\n  index ${kb(html.length)}  ${appName} ${kb(Buffer.byteLength(appJs))}  ${vendorName} ${kb(vendor.length)}`);
