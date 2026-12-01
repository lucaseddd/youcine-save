// Builds ready-to-install packages for Firefox and Chrome from the "extensao" folder.
//
//   node build.mjs
//
// Output:
//   dist/firefox/                 (Firefox: about:debugging -> Load Temporary Add-on -> manifest.json)
//   dist/chrome/                  (Chrome:  chrome://extensions -> Load unpacked -> this folder)
//   dist/youcine-save-firefox.zip (also the file to upload to addons.mozilla.org)
//   dist/youcine-save-chrome.zip
//
// The code is the same for both; only the manifest differs
// (Firefox: Manifest V2 · Chrome: Manifest V3, which Chrome requires).
//
// Zips are written by this script itself (standard ZIP, deflate, "/" paths, manifest.json at the
// root) so the result doesn't depend on whichever zip/tar tool the system has.

import { cpSync, rmSync, mkdirSync, renameSync, readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { join } from "node:path";

const SRC = "extensao";
const DIST = "dist";

// ---------- minimal ZIP writer ----------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function listFiles(dir, base = "") {
  return readdirSync(dir).sort().flatMap((name) => {
    const full = join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    return statSync(full).isDirectory() ? listFiles(full, rel) : [{ full, rel }];
  });
}

function writeZip(dir, outFile) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  // fixed DOS date/time (2026-01-01 00:00) so builds are reproducible
  const dosTime = 0, dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const { full, rel } of listFiles(dir)) {
    const data = readFileSync(full);
    const comp = deflateRawSync(data, { level: 9 });
    const name = Buffer.from(rel, "utf8");
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);        // version needed
    local.writeUInt16LE(0x0800, 6);    // flags: UTF-8 names
    local.writeUInt16LE(8, 8);         // deflate
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, comp);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);      // version made by
    central.writeUInt16LE(20, 6);      // version needed
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42); // local header offset (other fields stay 0)
    centrals.push(central, name);

    offset += 30 + name.length + comp.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const count = centrals.length / 2;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  writeFileSync(outFile, Buffer.concat([...locals, centralBuf, end]));
  return count;
}

// ---------- build ----------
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
  const zip = join(DIST, `youcine-save-${name}.zip`);
  const n = writeZip(out, zip);
  console.log(`✓ ${out}  +  ${zip} (${n} files)`);
}

pack("firefox", false);
pack("chrome", true);
