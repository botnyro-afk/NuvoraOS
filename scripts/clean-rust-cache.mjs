import { existsSync, readdirSync, statSync, rmSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = resolve(root, "src-tauri/target");

const args = process.argv.slice(2);
const includeDeps = args.includes("--deps");
const oldIndex = args.indexOf("--old");
const oldDays = oldIndex >= 0 ? Number(args[oldIndex + 1]) : NaN;

function dirSize(path) {
  let total = 0;
  const stack = [path];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else {
        try {
          total += statSync(full).size;
        } catch {
          /* file vanished mid-walk */
        }
      }
    }
  }
  return total;
}

function gb(bytes) {
  return (bytes / 1024 ** 3).toFixed(2);
}

function buildRunning() {
  try {
    const out = execSync("tasklist /FI \"IMAGENAME eq cargo.exe\" /NH", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.toLowerCase().includes("cargo.exe") || out.toLowerCase().includes("rustc.exe");
  } catch {
    return false;
  }
}

if (!existsSync(target)) {
  console.log("target/ yok, yapacak bir şey yok.");
  process.exit(0);
}

if (buildRunning()) {
  console.error("Bir cargo/rustc derlemesi çalışıyor. Bitmesini bekleyip tekrar dene.");
  process.exit(1);
}

if (args.includes("--help") || args.includes("-h")) {
  console.log(`Kullanım: bun run clean:rust [seçenekler]

  (varsayılan)   Sadece incremental oturumlarını siler. Derlenmiş bağımlılıklar
                 korunur; sonraki build yalnızca yerel crate'i yeniden derler.
  --old <gün>    Sadece belirtilen günden eski incremental oturumlarını siler.
  --deps         Ek olarak derlenmiş bağımlılıkları (deps/build) da siler.
                 Sonraki build TÜM bağımlılıkları baştan derler (yavaş).`);
  process.exit(0);
}

const incremental = join(target, "debug", "incremental");
let removed = 0;

if (existsSync(incremental)) {
  const sessions = readdirSync(incremental, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ path: join(incremental, entry.name), mtime: statSync(join(incremental, entry.name)).mtimeMs }));

  const cutoff = Number.isFinite(oldDays) ? Date.now() - oldDays * 86_400_000 : Infinity;
  const victims = sessions.filter((session) => session.mtime < cutoff);

  for (const session of victims) {
    removed += dirSize(session.path);
    rmSync(session.path, { recursive: true, force: true });
  }

  console.log(
    `incremental: ${victims.length}/${sessions.length} oturum silindi, ${gb(removed)} GB kazanıldı.`
  );
} else {
  console.log("incremental klasörü yok (zaten temiz).");
}

if (includeDeps) {
  for (const name of ["debug/deps", "debug/build", "debug/.fingerprint", "debug/incremental"]) {
    const path = join(target, ...name.split("/"));
    if (!existsSync(path)) continue;
    const size = dirSize(path);
    rmSync(path, { recursive: true, force: true });
    removed += size;
    console.log(`${name}: ${gb(size)} GB silindi.`);
  }
  console.log("Not: sonraki build tüm bağımlılıkları baştan derleyecek.");
}

console.log(`Toplam kazanılan alan: ${gb(removed)} GB`);
