import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

type Paw = "left" | "right" | null;

export function Pet() {
  const [paw, setPaw] = useState<Paw>(null);
  const [blink, setBlink] = useState(false);
  const timers = useRef<number[]>([]);

  const press = useCallback((side: Exclude<Paw, null>) => {
    setPaw(side);
    timers.current.push(window.setTimeout(() => setPaw((current) => (current === side ? null : current)), 130));
  }, []);

  useEffect(() => {
    const unlisten = listen<string>("pet-input", (event) => {
      if (event.payload === "key") press("left");
      else if (event.payload === "mouse") press("right");
    });
    return () => {
      unlisten.then((off) => off());
      timers.current.forEach((timer) => clearTimeout(timer));
    };
  }, [press]);

  useEffect(() => {
    let blinkTimer = 0;
    let openTimer = 0;
    const schedule = () => {
      blinkTimer = window.setTimeout(() => {
        setBlink(true);
        openTimer = window.setTimeout(() => setBlink(false), 140);
        schedule();
      }, 2500 + Math.random() * 3500);
    };
    schedule();
    return () => {
      clearTimeout(blinkTimer);
      clearTimeout(openTimer);
    };
  }, []);

  const close = async () => {
    await invoke("save_setting", { key: "nectar-bongocat-enabled", value: "false" }).catch(() => {});
    await getCurrentWebviewWindow().hide();
  };

  return (
    <div className="pet" data-tauri-drag-region>
      <button className="pet-close" onClick={close} aria-label="Kapat">
        ×
      </button>
      <svg viewBox="0 0 260 260" className="pet-cat" data-tauri-drag-region xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="pet-fur" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fdfbff" />
            <stop offset="1" stopColor="#ded6f5" />
          </linearGradient>
          <linearGradient id="pet-head" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset="1" stopColor="#e7e0f8" />
          </linearGradient>
        </defs>

        <ellipse cx="130" cy="248" rx="92" ry="9" fill="rgba(0,0,0,0.28)" />

        <g className="pet-keyboard">
          <rect x="38" y="206" width="184" height="34" rx="10" fill="#23222b" />
          <rect x="38" y="206" width="184" height="34" rx="10" fill="none" stroke="rgba(255,255,255,0.12)" />
          <g fill="#3a3946">
            <rect x="50" y="212" width="22" height="8" rx="2" />
            <rect x="78" y="212" width="22" height="8" rx="2" />
            <rect x="106" y="212" width="22" height="8" rx="2" />
            <rect x="134" y="212" width="22" height="8" rx="2" />
            <rect x="162" y="212" width="22" height="8" rx="2" />
            <rect x="190" y="212" width="20" height="8" rx="2" />
            <rect x="50" y="226" width="34" height="8" rx="2" />
            <rect x="90" y="226" width="22" height="8" rx="2" />
            <rect x="118" y="226" width="22" height="8" rx="2" />
            <rect x="146" y="226" width="22" height="8" rx="2" />
            <rect x="174" y="226" width="36" height="8" rx="2" />
          </g>
        </g>

        <path d="M176 196 q26 -4 30 -24 q2 -12 -8 -10 q-8 2 -8 12" fill="none" stroke="#ded6f5" strokeWidth="10" strokeLinecap="round" />

        <ellipse cx="130" cy="178" rx="56" ry="40" fill="url(#pet-fur)" />

        <g className={`pet-paw left${paw === "left" ? " hit" : ""}`}>
          <rect x="84" y="192" width="34" height="20" rx="10" fill="url(#pet-head)" />
          <path d="M92 208 v-4 M101 208 v-5 M110 208 v-4" stroke="#c9bfe6" strokeWidth="1.6" strokeLinecap="round" />
        </g>
        <g className={`pet-paw right${paw === "right" ? " hit" : ""}`}>
          <rect x="142" y="192" width="34" height="20" rx="10" fill="url(#pet-head)" />
          <path d="M150 208 v-4 M159 208 v-5 M168 208 v-4" stroke="#c9bfe6" strokeWidth="1.6" strokeLinecap="round" />
        </g>

        <g className="pet-head">
          <path d="M86 92 L78 54 q-2 -8 5 -4 L110 68 Z" fill="url(#pet-head)" />
          <path d="M174 92 L182 54 q2 -8 -5 -4 L150 68 Z" fill="url(#pet-head)" />
          <path d="M88 84 L84 62 L102 72 Z" fill="#f3b8cb" />
          <path d="M172 84 L176 62 L158 72 Z" fill="#f3b8cb" />
          <ellipse cx="130" cy="108" rx="54" ry="46" fill="url(#pet-head)" />
        </g>

        <g className={`pet-eyes${blink ? " blink" : ""}`}>
          <ellipse cx="110" cy="104" rx="6.5" ry="8.5" fill="#2a2438" />
          <ellipse cx="150" cy="104" rx="6.5" ry="8.5" fill="#2a2438" />
          <circle cx="112" cy="101" r="2" fill="#ffffff" />
          <circle cx="152" cy="101" r="2" fill="#ffffff" />
        </g>

        <ellipse cx="96" cy="122" rx="8" ry="4.5" fill="#f7b7c8" opacity="0.75" />
        <ellipse cx="164" cy="122" rx="8" ry="4.5" fill="#f7b7c8" opacity="0.75" />

        <path d="M126 116 h8 l-4 4 Z" fill="#e39ab4" />
        <path d="M130 120 q0 6 -7 7 M130 120 q0 6 7 7" fill="none" stroke="#b9a8d8" strokeWidth="1.6" strokeLinecap="round" />

        <g stroke="#c9bfe6" strokeWidth="1.4" strokeLinecap="round">
          <path d="M74 112 h-14 M75 118 l-14 4" />
          <path d="M186 112 h14 M185 118 l14 4" />
        </g>
      </svg>
    </div>
  );
}
