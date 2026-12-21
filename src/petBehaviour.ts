import { useEffect, useRef, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import type { SeasonEffect } from "./season";

/**
 * What the theme pet knows about the machine and the user.
 *
 * The pet is decoration, so everything here is best-effort: a failed call falls
 * back to "nothing is wrong", which leaves a calm pet rather than a frozen one.
 */
export interface PetAmbient {
  cpu: number;
  ram: number;
  battery: number | null;
  charging: boolean;
  idleSecs: number;
  /** A game owns the foreground: the pet should get out of the way. */
  game: boolean;
  fullscreen: boolean;
}

const CALM: PetAmbient = {
  cpu: 0,
  ram: 0,
  battery: null,
  charging: false,
  idleSecs: 0,
  game: false,
  fullscreen: false,
};

/** How often the pet sniffs the machine. Cheap enough to stay invisible. */
const POLL_MS = 15_000;

export function usePetAmbient(enabled: boolean): PetAmbient {
  const [ambient, setAmbient] = useState<PetAmbient>(CALM);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    if (!enabled) return;
    let timer = 0;

    const read = () => {
      if (document.hidden || document.documentElement.classList.contains("perf-lite")) return;
      invoke<PetAmbient>("get_pet_ambient")
        .then((next) => {
          if (!alive.current || !next) return;
          const mapped: PetAmbient = {
            cpu: Number(next.cpu) || 0,
            ram: Number(next.ram) || 0,
            battery:
              typeof next.battery === "number" ? next.battery : null,
            charging: !!next.charging,
            idleSecs: Number(next.idleSecs) || 0,
            game: !!next.game,
            fullscreen: !!next.fullscreen,
          };
          setAmbient((prev) =>
            prev.cpu === mapped.cpu &&
            prev.ram === mapped.ram &&
            prev.battery === mapped.battery &&
            prev.charging === mapped.charging &&
            prev.idleSecs === mapped.idleSecs &&
            prev.game === mapped.game &&
            prev.fullscreen === mapped.fullscreen
              ? prev
              : mapped
          );
        })
        .catch(() => {
          /* no host: leave the calm defaults in place */
        });
    };

    // One reading right away, so a hot machine shows up on the first minute
    // instead of after a quarter of an hour.
    read();
    timer = window.setInterval(read, POLL_MS);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
    };
  }, [enabled]);

  return ambient;
}

/* ── happiness ───────────────────────────────────────────────────────────── */

export const HAPPINESS_SETTING = "nuvoraos-pet-happiness";
const HAPPINESS_AT_SETTING = "nuvoraos-pet-happiness-at";

export const PET_HAPPINESS_EVENT = "nuvoraos-pet-happiness-sync";
export const PET_TREAT_EVENT = "nuvoraos-pet-treat";
export const PET_PLAY_EVENT = "nuvoraos-pet-play";

export interface PetSyncPayload {
  happiness: number;
  loves: number;
  days: number;
  updatedAt: number;
}

export type PetMoodTier = "ecstatic" | "happy" | "calm" | "shy";
export type PetBondTier = "new" | "friend" | "bestie" | "soulmate";

export function petMoodTier(happiness: number): PetMoodTier {
  if (happiness >= 90) return "ecstatic";
  if (happiness >= 70) return "happy";
  if (happiness >= 45) return "calm";
  return "shy";
}

export function petBondTier(loves: number): PetBondTier {
  if (loves >= 80) return "soulmate";
  if (loves >= 30) return "bestie";
  if (loves >= 10) return "friend";
  return "new";
}

/**
 * The pet's mood, 0-100. It is deliberately forgiving: petting is the only way
 * up, and time the only way down, with a floor so a week away never comes back
 * to a miserable animal. There is no feeding timer and nothing dies - this is a
 * friend, not a chore.
 */
function decayedHappiness(value: number, since: number, now: number): number {
  if (!since) return value;
  const hours = Math.max(0, now - since) / 3_600_000;
  // About 2.5 points an hour, with a floor of 20 so it can visibly drop during a
  // normal day instead of looking frozen, but a long trip never leaves a
  // miserable animal. The pet still recovers with a couple of pets.
  return Math.max(20, Math.min(100, value - hours * 2.5));
}

export function readHappiness(now = Date.now()): number {
  try {
    const value = Number(localStorage.getItem(HAPPINESS_SETTING));
    const since = Number(localStorage.getItem(HAPPINESS_AT_SETTING));
    if (!Number.isFinite(value)) return 70;
    return Math.round(decayedHappiness(value || 70, since || 0, now));
  } catch {
    return 70;
  }
}

/** Petting and treats. Returns the stored value. */
export function addHappiness(delta: number, now = Date.now()): number {
  const next = Math.max(0, Math.min(100, readHappiness(now) + delta));
  try {
    localStorage.setItem(HAPPINESS_SETTING, String(next));
    localStorage.setItem(HAPPINESS_AT_SETTING, String(now));
  } catch {
    /* storage is best effort */
  }
  return next;
}

/** 0..1, used to decide how often the pet shows it is pleased. */
export function happinessLevel(value: number): number {
  return Math.max(0, Math.min(1, value / 100));
}

/* ── clock and clothes ───────────────────────────────────────────────────── */

/** Late enough that a companion on your desk should be asleep too. */
export function isNight(date = new Date()): boolean {
  const h = date.getHours();
  return h >= 22 || h < 6;
}

/** The stretch where pets yawn and stretch rather than sprint. */
export function isMorning(date = new Date()): boolean {
  const h = date.getHours();
  return h >= 6 && h < 10;
}

export type PetDress = "scarf" | "glasses" | "none" | "crown" | "halo";

/**
 * Clothes that match the season on screen. The user's explicit accessory
 * always wins (handled by the caller); this is only the default so a winter
 * theme looks like winter without anyone opening settings.
 */
export function seasonalAccessory(season: SeasonEffect | null): PetDress {
  switch (season) {
    case "snow":
    case "rain":
    case "eclipse":
      return "scarf";
    case "helios":
    case "wave":
    case "blossom":
    case "rdr":
      return "glasses";
    case "minecraft":
      return "scarf";
    default:
      return "none";
  }
}

/* ── friendship memory (zero-stress bond) ───────────────────────────────── */

const FIRST_SEEN_KEY = "nuvoraos-pet-first-day";
const LOVE_COUNT_KEY = "nuvoraos-pet-loves";

export interface PetFriendship {
  days: number;
  loves: number;
}

export function readFriendship(now = Date.now()): PetFriendship {
  try {
    let first = Number(localStorage.getItem(FIRST_SEEN_KEY));
    if (!Number.isFinite(first) || first <= 0) {
      first = now;
      localStorage.setItem(FIRST_SEEN_KEY, String(first));
    }
    const loves = Math.max(0, Math.floor(Number(localStorage.getItem(LOVE_COUNT_KEY)) || 0));
    const days = Math.max(1, Math.floor((now - first) / 86_400_000) + 1);
    return { days, loves };
  } catch {
    return { days: 1, loves: 0 };
  }
}

export function recordPetLove(now = Date.now()): PetFriendship {
  const cur = readFriendship(now);
  const loves = cur.loves + 1;
  try {
    localStorage.setItem(LOVE_COUNT_KEY, String(loves));
  } catch {
    /* storage is best effort */
  }
  return { days: cur.days, loves };
}

/** Broadcasts updated happiness & love count across WebView2 windows (Dock/Notch/Settings). */
export function broadcastPetState(happiness: number, friendship: PetFriendship, now = Date.now()): void {
  const payload: PetSyncPayload = {
    happiness,
    loves: friendship.loves,
    days: friendship.days,
    updatedAt: now,
  };
  try {
    void emit(PET_HAPPINESS_EVENT, payload).catch(() => {});
  } catch {
    /* non-Tauri browser preview harness */
  }
}

/** Mirrors a sync event into this window's localStorage without re-broadcasting. */
export function syncPetStateFromPayload(payload: Partial<PetSyncPayload> | null | undefined): void {
  if (!payload) return;
  try {
    if (typeof payload.happiness === "number" && Number.isFinite(payload.happiness)) {
      localStorage.setItem(HAPPINESS_SETTING, String(Math.max(0, Math.min(100, Math.round(payload.happiness)))));
      localStorage.setItem(HAPPINESS_AT_SETTING, String(payload.updatedAt || Date.now()));
    }
    if (typeof payload.loves === "number" && Number.isFinite(payload.loves)) {
      localStorage.setItem(LOVE_COUNT_KEY, String(Math.max(0, Math.floor(payload.loves))));
    }
  } catch {
    /* storage is best effort */
  }
}
