import type { SeasonEffect } from "../season";
import { getLoadedPack } from "../packs/packStore";
import { sanitizeSvgMarkup } from "../packs/sanitize";

function scopeSvgIds(svg: string, suffix: string): string {
  if (!suffix) return svg;
  return svg
    .replace(/\bid="([^"]+)"/g, (_, id: string) => `id="${id}${suffix}"`)
    .replace(/url\(#([^)]+)\)/g, (_, id: string) => `url(#${id}${suffix})`);
}

/**
 * High-craft SVG pets that roam the top ridge of the dock for each theme.
 *
 * Free theme pets live inline; paid/pack pets (including snow/snowman and
 * premium themes) are loaded purely from external `.nuvoraospack` bundles.
 */
export function renderThemePetSvg(season: SeasonEffect | null, uid = ""): React.ReactNode {
  const s = uid ? `-${uid.replace(/[^a-zA-Z0-9_-]/g, "")}` : "";
  switch (season) {
    case "rain":
      return (
        <svg viewBox="0 0 28 22" width="25" height="19" fill="none">
          <defs>
            <radialGradient id={`petFrogBody${s}`} cx="35%" cy="28%" r="70%">
              <stop offset="0%" stopColor="#80f28b"/>
              <stop offset="55%" stopColor="#35b346"/>
              <stop offset="100%" stopColor="#145920"/>
            </radialGradient>
          </defs>
          <path d="M7.5,16 C4.5,16.5 3.5,19.5 6.5,19.8 M20.5,16 C23.5,16.5 24.5,19.5 21.5,19.8" stroke="#145920" strokeWidth="1.7" strokeLinecap="round"/>
          <ellipse cx="14" cy="14.5" rx="7.6" ry="5.0" fill={`url(#petFrogBody${s})`} stroke="#145920" strokeWidth="0.95"/>
          <ellipse className="pet-breathe" cx="14" cy="15.5" rx="4.8" ry="2.9" fill="#c2fad0"/>
          <circle cx="10" cy="9" r="2.9" fill={`url(#petFrogBody${s})`} stroke="#145920" strokeWidth="0.9"/>
          <circle cx="18" cy="9" r="2.9" fill={`url(#petFrogBody${s})`} stroke="#145920" strokeWidth="0.9"/>
          <g className="pet-eye">
            <circle cx="10" cy="8.9" r="1.35" fill="#111"/><circle cx="18" cy="8.9" r="1.35" fill="#111"/>
            <circle cx="9.5" cy="8.4" r="0.5" fill="#fff"/><circle cx="17.5" cy="8.4" r="0.5" fill="#fff"/>
          </g>
          <ellipse cx="8.2" cy="12.5" rx="1.2" ry="0.65" fill="rgba(255,140,160,0.45)"/>
          <ellipse cx="19.8" cy="12.5" rx="1.2" ry="0.65" fill="rgba(255,140,160,0.45)"/>
          <path d="M11.6,12.8 Q14,14.3 16.4,12.8" stroke="#145920" strokeWidth="0.85" strokeLinecap="round"/>
          <path className="pet-tongue" d="M14,13.2 Q19.5,11.5 23.8,9.2" stroke="#ff5e8a" strokeWidth="1.9" strokeLinecap="round"/>
          <circle className="pet-tongue" cx="23.8" cy="9.2" r="1.4" fill="#ff5e8a"/>
        </svg>
      );
    case "leaves":
      return (
        <svg viewBox="0 0 30 26" width="28" height="24" fill="none">
          <defs>
            <radialGradient id={`petCatFur${s}`} cx="34%" cy="22%" r="80%">
              <stop offset="0%" stopColor="#4a4354"/>
              <stop offset="46%" stopColor="#241f2b"/>
              <stop offset="100%" stopColor="#09080c"/>
            </radialGradient>
            <radialGradient id={`petCatHeadFur${s}`} cx="34%" cy="20%" r="78%">
              <stop offset="0%" stopColor="#544c5f"/>
              <stop offset="50%" stopColor="#282231"/>
              <stop offset="100%" stopColor="#0b0910"/>
            </radialGradient>
            <linearGradient id={`petCatTailFur${s}`} x1="0.1" y1="0.9" x2="0.9" y2="0.1">
              <stop offset="0%" stopColor="#332c3d"/>
              <stop offset="55%" stopColor="#1a1621"/>
              <stop offset="100%" stopColor="#07060a"/>
            </linearGradient>
            <radialGradient id={`petCatEye${s}`} cx="42%" cy="30%" r="72%">
              <stop offset="0%" stopColor="#ddffa2"/>
              <stop offset="52%" stopColor="#8fd94f"/>
              <stop offset="100%" stopColor="#3a7318"/>
            </radialGradient>
          </defs>
          <ellipse cx="14.6" cy="24.7" rx="9.2" ry="1.7" fill="rgba(0,0,0,0.45)"/>
          <g className="pet-tail">
            <path d="M20.2,22.4 C25.9,22.7 29.0,19.2 27.7,14.9 C26.8,11.6 23.8,10.5 22.6,12.4 C21.6,13.9 23.2,15.3 24.5,14.3" stroke={`url(#petCatTailFur${s})`} strokeWidth="3.15" strokeLinecap="round"/>
            <path d="M25.4,11.8 C27.3,13.2 28.0,16.1 27.4,18.4" stroke="rgba(200,186,220,0.22)" strokeWidth="0.8" strokeLinecap="round"/>
          </g>
          <ellipse className="pet-breathe" cx="13.8" cy="18.9" rx="7.5" ry="5.9" fill={`url(#petCatFur${s})`} stroke="#060509" strokeWidth="0.85"/>
          <path d="M14.1,15.5 C11.7,16.5 10.6,18.7 11.3,21.2 C12.5,22.5 14.5,22.8 15.8,21.7 C16.7,19.4 16.0,16.6 14.1,15.5 Z" fill="rgba(155,142,175,0.16)"/>
          <ellipse cx="10.6" cy="22.3" rx="1.95" ry="1.5" fill="#241f2b" stroke="#060509" strokeWidth="0.6"/>
          <ellipse cx="16.7" cy="22.4" rx="1.95" ry="1.5" fill="#241f2b" stroke="#060509" strokeWidth="0.6"/>
          <path d="M9.6,22.5 L9.4,23.2 M10.6,22.6 L10.5,23.3 M11.6,22.5 L11.5,23.2" stroke="rgba(205,195,220,0.26)" strokeWidth="0.4" strokeLinecap="round"/>
          <path d="M9.6,9.7 L8.1,3.0 L13.3,6.6 Z" fill={`url(#petCatHeadFur${s})`} stroke="#060509" strokeWidth="0.85" strokeLinejoin="round"/>
          <path d="M19.5,9.5 L21.2,2.8 L16.0,6.5 Z" fill={`url(#petCatHeadFur${s})`} stroke="#060509" strokeWidth="0.85" strokeLinejoin="round"/>
          <path d="M10.4,8.6 L9.6,4.8 L12.3,6.9 Z" fill="#c98aa8"/>
          <path d="M18.7,8.5 L19.6,4.6 L16.8,6.8 Z" fill="#c98aa8"/>
          <ellipse cx="14.5" cy="11.6" rx="6.4" ry="5.7" fill={`url(#petCatHeadFur${s})`} stroke="#060509" strokeWidth="0.85"/>
          <path d="M10.1,9.6 C11.4,7.1 13.6,6.2 15.7,6.7" stroke="rgba(216,204,234,0.3)" strokeWidth="0.9" strokeLinecap="round"/>
          <g className="pet-eye">
            <ellipse cx="12.1" cy="11.3" rx="1.55" ry="1.8" fill={`url(#petCatEye${s})`} stroke="#1a1408" strokeWidth="0.35"/>
            <ellipse cx="16.9" cy="11.3" rx="1.55" ry="1.8" fill={`url(#petCatEye${s})`} stroke="#1a1408" strokeWidth="0.35"/>
            <ellipse cx="12.1" cy="11.3" rx="0.44" ry="1.55" fill="#0d1207"/>
            <ellipse cx="16.9" cy="11.3" rx="0.44" ry="1.55" fill="#0d1207"/>
            <circle cx="11.58" cy="10.55" r="0.4" fill="#fff"/>
            <circle cx="16.38" cy="10.55" r="0.4" fill="#fff"/>
          </g>
          <ellipse cx="14.5" cy="14.2" rx="3.1" ry="2.3" fill="rgba(180,164,196,0.14)"/>
          <path d="M13.4,13.5 L15.6,13.5 L14.5,14.5 Z" fill="#e78aa6"/>
          <path d="M14.5,14.5 L14.5,15.1" stroke="#6b5a70" strokeWidth="0.5" strokeLinecap="round"/>
          <path d="M14.5,15.1 Q13.5,16.0 12.7,15.3 M14.5,15.1 Q15.5,16.0 16.3,15.3" stroke="#6b5a70" strokeWidth="0.5" strokeLinecap="round"/>
          <path d="M9.9,12.4 L6.1,11.5 M9.9,13.5 L6.1,13.9 M19.1,12.4 L22.9,11.5 M19.1,13.5 L22.9,13.9" stroke="rgba(226,218,240,0.6)" strokeWidth="0.45" strokeLinecap="round"/>
          <ellipse cx="10.2" cy="13.4" rx="1.15" ry="0.6" fill="rgba(220,120,150,0.22)"/>
          <ellipse cx="18.8" cy="13.4" rx="1.15" ry="0.6" fill="rgba(220,120,150,0.22)"/>
        </svg>
      );
    case "blossom":
      return (
        <svg viewBox="0 0 30 28" width="27" height="25" fill="none">
          <defs>
            <radialGradient id={`petRabbitFur${s}`} cx="36%" cy="22%" r="78%">
              <stop offset="0%" stopColor="#ffffff"/>
              <stop offset="52%" stopColor="#f7f3f8"/>
              <stop offset="100%" stopColor="#d8d1e0"/>
            </radialGradient>
            <linearGradient id={`petRabbitEarInner${s}`} x1="0.5" y1="0" x2="0.5" y2="1">
              <stop offset="0%" stopColor="#ffdbe9"/>
              <stop offset="70%" stopColor="#f6b7ce"/>
              <stop offset="100%" stopColor="#e296b6"/>
            </linearGradient>
          </defs>
          <ellipse cx="14.6" cy="26.3" rx="8.6" ry="1.6" fill="rgba(0,0,0,0.4)"/>
          <circle cx="7.0" cy="20.2" r="2.9" fill="#ffffff" stroke="#d5cddf" strokeWidth="0.8"/>
          <circle cx="6.4" cy="19.6" r="1.15" fill="#fdfbfe"/>
          <ellipse className="pet-breathe" cx="14.6" cy="20.0" rx="7.0" ry="5.7" fill={`url(#petRabbitFur${s})`} stroke="#d2c9dc" strokeWidth="0.85"/>
          <ellipse cx="18.0" cy="21.4" rx="4.3" ry="3.5" fill="#fbf8fd" stroke="#d7cfe0" strokeWidth="0.6"/>
          <ellipse cx="17.3" cy="24.3" rx="2.9" ry="1.55" fill="#ffffff" stroke="#d2c9dc" strokeWidth="0.7"/>
          <path d="M15.4,24.3 L15.1,24.9 M16.5,24.6 L16.3,25.1 M17.6,24.6 L17.5,25.1" stroke="rgba(188,172,204,0.5)" strokeWidth="0.4" strokeLinecap="round"/>
          <g className="pet-ear-l">
            <path d="M11.6,12.2 C10.2,7.4 9.4,2.6 11.9,2.3 C14.3,2.0 14.1,7.0 13.9,11.8 Z" fill={`url(#petRabbitFur${s})`} stroke="#d2c9dc" strokeWidth="0.85"/>
            <path d="M11.9,10.4 C11.3,7.0 11.2,4.4 12.1,4.3 C13.0,4.2 12.9,6.9 12.8,10.2 Z" fill={`url(#petRabbitEarInner${s})`}/>
          </g>
          <g className="pet-ear-r">
            <path d="M17.4,12.2 C18.8,7.4 19.6,2.6 17.1,2.3 C14.7,2.0 14.9,7.0 15.1,11.8 Z" fill={`url(#petRabbitFur${s})`} stroke="#d2c9dc" strokeWidth="0.85"/>
            <path d="M17.1,10.4 C17.7,7.0 17.8,4.4 16.9,4.3 C16.0,4.2 16.1,6.9 16.2,10.2 Z" fill={`url(#petRabbitEarInner${s})`}/>
          </g>
          <ellipse cx="14.6" cy="14.4" rx="6.1" ry="5.4" fill={`url(#petRabbitFur${s})`} stroke="#d2c9dc" strokeWidth="0.85"/>
          <path d="M10.6,11.4 C11.8,9.3 13.7,8.7 15.5,9.0" stroke="rgba(255,255,255,0.95)" strokeWidth="0.95" strokeLinecap="round"/>
          <g className="pet-eye">
            <ellipse cx="12.2" cy="14.1" rx="1.05" ry="1.3" fill="#2b2230"/>
            <ellipse cx="17.0" cy="14.1" rx="1.05" ry="1.3" fill="#2b2230"/>
            <circle cx="11.84" cy="13.62" r="0.38" fill="#fff"/>
            <circle cx="16.64" cy="13.62" r="0.38" fill="#fff"/>
          </g>
          <ellipse cx="10.1" cy="16.1" rx="1.3" ry="0.72" fill="rgba(255,150,185,0.4)"/>
          <ellipse cx="19.1" cy="16.1" rx="1.3" ry="0.72" fill="rgba(255,150,185,0.4)"/>
          <path d="M13.7,15.7 L15.5,15.7 L14.6,16.7 Z" fill="#f0729a"/>
          <path d="M14.6,16.7 L14.6,17.3" stroke="#c395ae" strokeWidth="0.5" strokeLinecap="round"/>
          <path d="M14.6,17.3 Q13.6,18.1 12.8,17.4 M14.6,17.3 Q15.6,18.1 16.4,17.4" stroke="#c395ae" strokeWidth="0.5" strokeLinecap="round"/>
          <rect x="13.82" y="17.32" width="1.56" height="1.1" rx="0.3" fill="#fff" stroke="#ddd4e4" strokeWidth="0.3"/>
          <path d="M10.4,15.9 L7.0,15.2 M10.4,16.9 L7.0,17.3 M18.8,15.9 L22.2,15.2 M18.8,16.9 L22.2,17.3" stroke="rgba(210,196,224,0.85)" strokeWidth="0.45" strokeLinecap="round"/>
          <ellipse cx="11.5" cy="23.4" rx="1.6" ry="1.1" fill="#ffffff" stroke="#d7cfe0" strokeWidth="0.55"/>
          <ellipse cx="14.3" cy="23.6" rx="1.6" ry="1.1" fill="#ffffff" stroke="#d7cfe0" strokeWidth="0.55"/>
        </svg>
      );
    case "eclipse":
      return (
        <svg viewBox="0 0 26 24" width="23" height="21" fill="none">
          <defs>
            <radialGradient id={`petOwlBody${s}`} cx="38%" cy="28%" r="72%">
              <stop offset="0%" stopColor="#2e3547"/>
              <stop offset="60%" stopColor="#12151f"/>
              <stop offset="100%" stopColor="#06080d"/>
            </radialGradient>
          </defs>
          <path d="M7.5,7.5 L5.8,4.2 L10.2,6.2 L15.8,6.2 L20.2,4.2 L18.5,7.5 C20.5,9.8 20.8,16.2 18,19 C15.8,20.8 10.2,20.8 8,19 C5.2,16.2 5.5,9.8 7.5,7.5 Z" fill={`url(#petOwlBody${s})`} stroke="#c4d6f2" strokeWidth="0.9"/>
          <path className="pet-wing-l" d="M6.5,12 C5.2,14.2 5.8,17 7.8,18.2" stroke="#9eb6de" strokeWidth="0.9" strokeLinecap="round"/>
          <path className="pet-wing-r" d="M19.5,12 C20.8,14.2 20.2,17 18.2,18.2" stroke="#9eb6de" strokeWidth="0.9" strokeLinecap="round"/>
          <circle cx="10.4" cy="11.0" r="2.3" fill="#06080e" stroke="#e2ecfc" strokeWidth="0.75"/>
          <circle cx="15.6" cy="11.0" r="2.3" fill="#06080e" stroke="#e2ecfc" strokeWidth="0.75"/>
          <g className="pet-eye">
            <circle cx="10.4" cy="11.0" r="1.0" fill="#f2f7ff"/><circle cx="15.6" cy="11.0" r="1.0" fill="#f2f7ff"/>
          </g>
          <path d="M12.1,12.4 L13,14.2 L13.9,12.4 Z" fill="#c4d6f2"/>
          <path d="M10.2,19.8 L10.2,21.8 M15.8,19.8 L15.8,21.8" stroke="#9ab0d4" strokeWidth="1.3" strokeLinecap="round"/>
        </svg>
      );
    case "gilded":
    case "helios":
      return (
        <svg viewBox="0 0 28 22" width="24" height="19" fill="none">
          <defs>
            <radialGradient id={`petBeeBody${s}`} cx="35%" cy="28%" r="70%">
              <stop offset="0%" stopColor="#ffe999"/>
              <stop offset="55%" stopColor="#e6a422"/>
              <stop offset="100%" stopColor="#7a4c06"/>
            </radialGradient>
          </defs>
          <g className="pet-wing-l">
            <ellipse cx="9.8" cy="8.8" rx="4.6" ry="2.6" transform="rotate(-24 9.8 8.8)" fill="rgba(255,248,214,0.82)" stroke="#c98512" strokeWidth="0.8"/>
          </g>
          <g className="pet-wing-r">
            <ellipse cx="18.2" cy="8.8" rx="4.6" ry="2.6" transform="rotate(24 18.2 8.8)" fill="rgba(255,248,214,0.82)" stroke="#c98512" strokeWidth="0.8"/>
          </g>
          <ellipse cx="14" cy="13.5" rx="4.6" ry="5.4" fill={`url(#petBeeBody${s})`} stroke="#6e4405" strokeWidth="0.95"/>
          <path d="M10.0,12.4 H18.0 M10.0,15.2 H18.0" stroke="#6e4405" strokeWidth="1.15"/>
          <circle cx="14" cy="8.0" r="2.2" fill="#7d4f06"/>
          <circle cx="13.2" cy="7.5" r="0.55" fill="#fff9e2"/><circle cx="14.8" cy="7.5" r="0.55" fill="#fff9e2"/>
        </svg>
      );
    case "vice":
      return (
        <svg viewBox="0 0 32 28" width="29" height="25" fill="none">
          <defs>
            <linearGradient id={`petFlamingoBody${s}`} x1="0.1" y1="0.1" x2="0.9" y2="1">
              <stop offset="0%" stopColor="#ffd6e8"/>
              <stop offset="45%" stopColor="#ff8fc0"/>
              <stop offset="100%" stopColor="#d63f7c"/>
            </linearGradient>
            <linearGradient id={`petFlamingoWing${s}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#ffe3ef"/>
              <stop offset="100%" stopColor="#f56aa6"/>
            </linearGradient>
            <linearGradient id={`petFlamingoNeck${s}`} x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="#e04a86"/>
              <stop offset="100%" stopColor="#ffb6d4"/>
            </linearGradient>
          </defs>
          {/* su yansıması */}
          <ellipse cx="16" cy="26" rx="9.5" ry="1.7" fill="rgba(70,232,224,0.16)" stroke="rgba(70,232,224,0.35)" strokeWidth="0.5"/>
          {/* bacaklar */}
          <path d="M15.2,20.2 L14.8,25.2 M14.8,25.2 L13.9,25.9" stroke="#c23a72" strokeWidth="0.9" strokeLinecap="round"/>
          <path d="M18.8,20.4 L19.6,24.4 L18.9,25.4" stroke="#c23a72" strokeWidth="0.9" strokeLinecap="round"/>
          {/* kuyruk tüyleri */}
          <path d="M7.6,15.4 C4.6,13.8 4.2,18.6 7.4,20.2" fill={`url(#petFlamingoWing${s})`} stroke="#a82d5e" strokeWidth="0.6"/>
          {/* gövde */}
          <ellipse className="pet-breathe" cx="15" cy="17" rx="8.2" ry="6.1" fill={`url(#petFlamingoBody${s})`} stroke="#a82d5e" strokeWidth="0.85"/>
          {/* kanat */}
          <path d="M11.6,14.6 C14.8,12.8 19.6,13.6 21.2,16.8 C18.6,19.8 13.8,20.2 11.2,18.2 Z" fill={`url(#petFlamingoWing${s})`} stroke="#b53367" strokeWidth="0.6"/>
          <path d="M13.4,16.4 C15.6,15.4 18.2,15.6 19.8,16.9 M13.0,17.8 C15.2,16.9 17.6,17.1 19.2,18.2" stroke="rgba(255,255,255,0.55)" strokeWidth="0.45" strokeLinecap="round"/>
          {/* boyun */}
          <path d="M21.2,14.2 C25.4,13.2 25.8,9.2 23.4,6.9" stroke={`url(#petFlamingoNeck${s})`} strokeWidth="2.5" strokeLinecap="round"/>
          {/* baş */}
          <circle cx="23.2" cy="6.2" r="2.5" fill={`url(#petFlamingoBody${s})`} stroke="#a82d5e" strokeWidth="0.7"/>
          {/* ibik */}
          <path d="M23.8,3.8 C24.6,2.6 25.6,2.2 26.4,2.6 C25.8,3.2 25.2,3.9 24.8,4.5 Z" fill="#ff9fc5" stroke="#b53367" strokeWidth="0.4"/>
          {/* gaga */}
          <path d="M21.2,6.5 C19.6,6.9 18.5,7.9 19.1,8.6 C19.9,9.4 21.4,8.1 21.9,7.1 Z" fill="#fff4f8" stroke="#c98aa6" strokeWidth="0.5"/>
          <path d="M19.1,8.6 C18.8,8.9 18.5,8.9 18.2,8.7 C18.5,8.3 18.9,8.3 19.1,8.6 Z" fill="#2a1622"/>
          {/* göz + yanak */}
          <g className="pet-eye">
            <circle cx="23.6" cy="5.8" r="0.72" fill="#2a1622"/>
            <circle cx="23.4" cy="5.55" r="0.24" fill="#fff"/>
          </g>
          <ellipse cx="24.8" cy="7.2" rx="0.9" ry="0.5" fill="rgba(255,120,170,0.45)"/>
        </svg>
      );
    case "aurora":
      return (
        <svg viewBox="0 0 32 24" width="27" height="20" fill="none">
          <defs>
            <linearGradient id={`petAuroraFox${s}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ffffff"/>
              <stop offset="55%" stopColor="#d7f7f7"/>
              <stop offset="100%" stopColor="#6ee7b7"/>
            </linearGradient>
            <linearGradient id={`petAuroraTail${s}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#a7f3d0"/>
              <stop offset="55%" stopColor="#38bdf8"/>
              <stop offset="100%" stopColor="#a78bfa"/>
            </linearGradient>
          </defs>
          <path className="pet-tail" d="M7.2,16.5 C3.0,15.0 2.0,10.2 5.2,9.4 C7.8,8.8 9.2,12.4 9.0,16.0 Z" fill={`url(#petAuroraTail${s})`} stroke="#5eead4" strokeWidth="0.75"/>
          <circle className="pet-tail" cx="4.8" cy="11.2" r="1.4" fill="#ffffff" opacity="0.88"/>
          <path d="M8.5,16.8 C9.0,11.8 13.5,9.8 18.8,10.8 C21.4,11.3 23.0,13.6 22.5,16.8 Z" fill={`url(#petAuroraFox${s})`} stroke="#7dd3fc" strokeWidth="0.8"/>
          <path d="M10.5,15.2 Q15.5,13.8 19.2,15.4" stroke="rgba(167, 139, 250, 0.5)" strokeWidth="0.7" fill="none" strokeLinecap="round"/>
          <path className="pet-ear-l" d="M17.0,10.5 L16.2,5.6 L19.8,9.2 Z" fill="#e6f9ff" stroke="#5eead4" strokeWidth="0.75"/>
          <path className="pet-ear-l" d="M17.2,9.5 L16.9,6.8 L18.9,8.9 Z" fill="#c4b5fd" opacity="0.72"/>
          <path className="pet-ear-r" d="M20.4,10.2 L22.8,5.6 L23.1,10.4 Z" fill="#e6f9ff" stroke="#7dd3fc" strokeWidth="0.75"/>
          <path className="pet-ear-r" d="M21.0,9.5 L22.4,6.8 L22.6,9.7 Z" fill="#c4b5fd" opacity="0.72"/>
          <ellipse cx="21.0" cy="12.2" rx="3.9" ry="3.2" fill={`url(#petAuroraFox${s})`} stroke="#7dd3fc" strokeWidth="0.75"/>
          <circle cx="24.6" cy="12.5" r="0.95" fill="#0f172a"/>
          <g className="pet-eye">
            <circle cx="21.4" cy="11.6" r="1.05" fill="#0f172a"/>
            <circle cx="21.1" cy="11.3" r="0.38" fill="#a7f3d0"/>
          </g>
          <path className="pet-legs" d="M12.0,17.2 L12.0,20.8 M15.3,17.2 L15.3,20.8 M19.7,17.2 L19.7,20.8" stroke="#64748b" strokeWidth="1.4" strokeLinecap="round"/>
        </svg>
      );
    default: {
      if (!season) return null;
      const svg = getLoadedPack(season)?.petSvg ?? getLoadedPack("pets")?.pets?.[season];
      if (!svg) return null;
      return (
        <span
          className="nuvoraos-pack-pet-svg"
          style={{ display: "inline-flex", alignItems: "flex-end", lineHeight: 0 }}
          dangerouslySetInnerHTML={{ __html: scopeSvgIds(sanitizeSvgMarkup(svg), s) }}
        />
      );
    }
  }
}
