import { createHmac, randomBytes } from "node:crypto";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const HMAC_SECRET = "NuvoraOS-Pro-License-HMAC-2026-v1::botnyro-afk";

function randomSerial6() {
  const bytes = randomBytes(6);
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += ALPHABET[bytes[i] & 31];
  }
  return out;
}

function generateKey(serial6 = randomSerial6()) {
  const cleanSerial = serial6.toUpperCase().replace(/[^A-Z2-9]/g, "").slice(0, 6);
  if (cleanSerial.length !== 6 || ![...cleanSerial].every((c) => ALPHABET.includes(c))) {
    throw new Error(`Serial must be 6 characters from: ${ALPHABET}`);
  }
  const payload = `PR${cleanSerial}`;
  const digest = createHmac("sha256", HMAC_SECRET).update(`NUVORAOS_PRO_V1:${payload}`).digest();
  let sig = "";
  for (let i = 0; i < 12; i++) {
    sig += ALPHABET[digest[i] & 0x1f];
  }
  const body = `${payload}${sig}`;
  return `NUVORA-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}-${body.slice(12, 16)}-${body.slice(16, 20)}`;
}

const arg = process.argv[2];
const count = arg && /^\d+$/.test(arg) ? Math.min(Math.max(Number(arg), 1), 100) : 1;

if (arg && !/^\d+$/.test(arg)) {
  console.log(generateKey(arg));
} else {
  for (let i = 0; i < count; i++) {
    console.log(generateKey());
  }
}

