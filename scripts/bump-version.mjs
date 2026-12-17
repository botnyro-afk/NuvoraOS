import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
  console.error("Usage: bun run bump <major.minor.patch>");
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function updateJson(relativePath) {
  const path = resolve(root, relativePath);
  const json = JSON.parse(readFileSync(path, "utf8"));
  json.version = version;
  writeFileSync(path, JSON.stringify(json, null, 2) + "\n");
}

function updateCargoToml() {
  const path = resolve(root, "src-tauri/Cargo.toml");
  const content = readFileSync(path, "utf8");
  writeFileSync(path, content.replace(/^version = "[^"]*"/m, `version = "${version}"`));
}

function updateCargoLock(relativePath, packageName) {
  const path = resolve(root, relativePath);
  const content = readFileSync(path, "utf8");
  const pattern = new RegExp(`(\\[\\[package\\]\\]\\nname = "${packageName}"\\nversion = ")[^"]*(")`);
  writeFileSync(path, content.replace(pattern, `$1${version}$2`));
}

function updateInstallerCargoToml() {
  const path = resolve(root, "installer-app/src-tauri/Cargo.toml");
  const content = readFileSync(path, "utf8");
  writeFileSync(path, content.replace(/^version = "[^"]*"/m, `version = "${version}"`));
}

function updatePackageLockJson(relativePath) {
  const path = resolve(root, relativePath);
  const json = JSON.parse(readFileSync(path, "utf8"));
  json.version = version;
  if (json.packages?.[""]) json.packages[""].version = version;
  writeFileSync(path, JSON.stringify(json, null, 2) + "\n");
}

function updateReleaseBadge() {
  const path = resolve(root, "README.md");
  const content = readFileSync(path, "utf8");
  writeFileSync(path, content.replace(/shieldcn\.dev\/badge\/release-v[\d.]+\.svg/, `shieldcn.dev/badge/release-v${version}.svg`));
}

updateJson("package.json");
updateJson("src-tauri/tauri.conf.json");
updateCargoToml();
updateCargoLock("src-tauri/Cargo.lock", "nuvoraos");
updatePackageLockJson("package-lock.json");

// installer-app varsa güncelle, yoksa atla
try { updateJson("installer-app/package.json"); } catch {}
try { updateJson("installer-app/src-tauri/tauri.conf.json"); } catch {}
try { updateInstallerCargoToml(); } catch {}
try { updateCargoLock("installer-app/src-tauri/Cargo.lock", "nuvoraos-installer"); } catch {}
try { updatePackageLockJson("installer-app/package-lock.json"); } catch {}

console.log(`✅ Sürüm ${version} olarak güncellendi (package.json, tauri.conf.json, Cargo.toml, Cargo.lock)`);
