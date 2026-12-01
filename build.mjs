// Builds ready-to-install packages for Firefox and Chrome from the "extensao" folder.
//
//   node build.mjs
//
// Output:
//   dist/firefox/                 (Firefox: about:debugging -> Load Temporary Add-on -> manifest.json)
//   dist/chrome/                  (Chrome:  chrome://extensions -> Load unpacked -> this folder)
//   dist/youcine-save-firefox.zip
//   dist/youcine-save-chrome.zip
//
// The code is the same for both; only the manifest differs
// (Firefox: Manifest V2 · Chrome: Manifest V3, which Chrome requires).

import { cpSync, rmSync, mkdirSync, renameSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const SRC = "extensao";
const DIST = "dist";

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST);

function pack(name, useChromeManifest) {
  const out = join(DIST, name);
  cpSync(SRC, out, { recursive: true });
  if (useChromeManifest) {
    rmSync(join(out, "manifest.json"));
    renameSync(join(out, "manifest.chrome.json"), join(out, "manifest.json"));
  } else {
    rmSync(join(out, "manifest.chrome.json"));
  }
  const zip = join("..", `youcine-save-${name}.zip`);
  try {
    // zip the folder CONTENTS (manifest.json at the root of the zip)
    if (process.platform === "win32") execFileSync("tar", ["-a", "-c", "-f", zip, "*"], { cwd: out, shell: true });
    else execFileSync("zip", ["-r", "-q", zip, "."], { cwd: out });
  } catch (e) {
    console.warn(`(could not create ${name} zip: ${e.message}) — the folder ${out} still works`);
  }
  console.log(`✓ ${out}${existsSync(join(DIST, `youcine-save-${name}.zip`)) ? ` + dist/youcine-save-${name}.zip` : ""}`);
}

pack("firefox", false);
pack("chrome", true);
