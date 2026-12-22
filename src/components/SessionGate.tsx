import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/**
 * Keeps the notch, dock and pet off the screen until a Discord account is
 * signed in. The login window is the only surface that runs without a session;
 * it broadcasts `discord-session-changed` after a successful sign-in and every
 * gated window renders on that event.
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const [signedIn, setSignedIn] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    invoke<boolean>("login_required")
      .then((required) => {
        if (!required && alive) setSignedIn(true);
      })
      .catch(() => {});
    invoke<unknown | null>("discord_profile")
      .then((profile) => {
        if (alive && profile) setSignedIn(true);
      })
      .catch(() => {
        // A backend hiccup must not lock the whole app out.
        if (alive) setSignedIn(true);
      })
      .finally(() => {
        if (alive) setReady(true);
      });
    const unlisten = listen("discord-session-changed", () => setSignedIn(true));
    return () => {
      alive = false;
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, []);

  if (!ready || !signedIn) return null;
  return <>{children}</>;
}
