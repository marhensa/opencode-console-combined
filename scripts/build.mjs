import { cp, mkdir, readdir, rm, copyFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";

const root = dirname(import.meta.dir);
const dist = join(root, "dist");
const releases = join(root, "releases");

async function copyInto(from, to) {
  await mkdir(to, { recursive: true });
  for (const name of await readdir(from)) {
    await cp(join(from, name), join(to, name), { recursive: true });
  }
}

async function target(name) {
  const out = join(dist, name);
  await copyInto(join(root, "src"), out);
  await copyInto(join(root, "platform", name), out);
  return out;
}

function zip(dir, file) {
  if (process.platform === "win32") {
    const cmd = `Compress-Archive -Path (Join-Path '${dir}' '*') -DestinationPath '${file}' -Force`;
    const r = spawnSync("powershell", ["-NoProfile", "-Command", cmd], { stdio: "inherit" });
    if (r.status !== 0) throw new Error("zip failed: " + file);
  } else {
    const r = spawnSync("zip", ["-rq", file, "."], { cwd: dir, stdio: "inherit" });
    if (r.status !== 0) throw new Error("zip failed: " + file);
  }
}

await rm(dist, { recursive: true, force: true });
await mkdir(releases, { recursive: true });

const chrome = await target("chrome");
const firefox = await target("firefox");

const ffZip = join(releases, "opencode-console-combined-firefox.zip");
zip(firefox, ffZip);
await copyFile(ffZip, join(releases, "opencode-console-combined-firefox.xpi"));
zip(chrome, join(releases, "opencode-console-combined-chrome.zip"));

console.log("built  dist/chrome");
console.log("built  dist/firefox");
console.log("wrote  releases/opencode-console-combined-firefox.zip");
console.log("wrote  releases/opencode-console-combined-firefox.xpi");
console.log("wrote  releases/opencode-console-combined-chrome.zip");
