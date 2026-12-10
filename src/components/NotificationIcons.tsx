import type { CSSProperties } from "react";

export interface NotificationBrand {
  color: string;
  bg: string;
  border: string;
  glow: string;
}

export const NOTIFICATION_BRANDS: Record<string, NotificationBrand> = {
  discord: {
    color: "#7B86FF",
    bg: "rgba(88, 101, 242, 0.22)",
    border: "rgba(123, 134, 255, 0.45)",
    glow: "rgba(88, 101, 242, 0.45)",
  },
  whatsapp: {
    color: "#32E574",
    bg: "rgba(37, 211, 102, 0.20)",
    border: "rgba(50, 229, 116, 0.45)",
    glow: "rgba(37, 211, 102, 0.42)",
  },
  telegram: {
    color: "#38B6FF",
    bg: "rgba(38, 165, 228, 0.20)",
    border: "rgba(56, 182, 255, 0.45)",
    glow: "rgba(38, 165, 228, 0.40)",
  },
  slack: {
    color: "#F24976",
    bg: "rgba(224, 30, 90, 0.20)",
    border: "rgba(242, 73, 118, 0.42)",
    glow: "rgba(224, 30, 90, 0.35)",
  },
  teams: {
    color: "#8D8FFF",
    bg: "rgba(98, 100, 167, 0.24)",
    border: "rgba(141, 143, 255, 0.42)",
    glow: "rgba(98, 100, 167, 0.38)",
  },
  mail: {
    color: "#3EA6FF",
    bg: "rgba(10, 132, 255, 0.20)",
    border: "rgba(62, 166, 255, 0.42)",
    glow: "rgba(10, 132, 255, 0.35)",
  },
  spotify: {
    color: "#22E568",
    bg: "rgba(29, 185, 84, 0.20)",
    border: "rgba(34, 229, 104, 0.42)",
    glow: "rgba(29, 185, 84, 0.35)",
  },
  browser: {
    color: "#FFB340",
    bg: "rgba(255, 159, 10, 0.20)",
    border: "rgba(255, 179, 64, 0.42)",
    glow: "rgba(255, 159, 10, 0.32)",
  },
  system: {
    color: "#64D2FF",
    bg: "rgba(100, 210, 255, 0.18)",
    border: "rgba(100, 210, 255, 0.38)",
    glow: "rgba(100, 210, 255, 0.30)",
  },
  other: {
    color: "#E5E7EB",
    bg: "rgba(255, 255, 255, 0.14)",
    border: "rgba(255, 255, 255, 0.28)",
    glow: "rgba(255, 255, 255, 0.24)",
  },
};

export function getNotificationBrand(app: string): NotificationBrand {
  return NOTIFICATION_BRANDS[app] ?? NOTIFICATION_BRANDS.other;
}

export function DiscordSvgIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028ZM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418Z" />
    </svg>
  );
}

export function WhatsAppSvgIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12.031 2C6.51 2 2.02 6.49 2.02 12.011c0 1.768.462 3.494 1.34 5.016L2 22l5.095-1.336a9.97 9.97 0 0 0 4.936 1.304h.004c5.52 0 10.01-4.49 10.01-10.011C22.045 6.436 17.551 2 12.031 2Zm5.834 14.185c-.246.693-1.448 1.326-2.01 1.404-.508.071-1.168.101-1.883-.125a17.2 17.2 0 0 1-1.706-.631c-2.996-1.294-4.953-4.324-5.103-4.523-.15-.2-1.22-1.622-1.22-3.094 0-1.472.771-2.195 1.044-2.495.274-.3.598-.375.797-.375.2 0 .399.002.573.01.184.009.43-.07.673.513.249.6.847 2.067.922 2.217.075.15.125.325.025.524-.1.2-.15.325-.299.5-.15.174-.315.39-.449.524-.149.149-.304.312-.131.611.174.3.773 1.275 1.66 2.065 1.14 1.016 2.101 1.331 2.4 1.481.299.15.473.125.648-.075.175-.2.747-.873.947-1.172.199-.3.399-.25.673-.15.274.1 1.745.823 2.044.972.299.15.498.225.573.349.075.125.075.723-.171 1.416Z" />
    </svg>
  );
}

export function TelegramSvgIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0Zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635Z" />
    </svg>
  );
}

export function SlackSvgIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52Zm1.271 0a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313ZM8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834Zm0 1.271a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312Zm10.122 2.521a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834Zm-1.268 0a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312Zm-2.523 10.122a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52Zm0-1.268a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313Z" />
    </svg>
  );
}

export function MailSvgIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="4.5" width="19" height="15" rx="3" />
      <path d="m3.5 6 8.5 6.5L20.5 6" />
    </svg>
  );
}

export function BrowserSvgIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" />
      <circle cx="12" cy="12" r="3.6" fill="currentColor" />
      <path d="M12 8.4h8.6M8.9 13.8l-4.3 7.4M8.9 10.2 4.6 2.8" />
    </svg>
  );
}

export function BellSvgIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.5a6.5 6.5 0 0 0-6.5 6.5v3.7l-1.65 2.75a1 1 0 0 0 .86 1.51h14.58a1 1 0 0 0 .86-1.51L18.5 12.7V9A6.5 6.5 0 0 0 12 2.5Zm-2.6 16a2.6 2.6 0 0 0 5.2 0H9.4Z" />
    </svg>
  );
}

export function AppSvgGlyph({ app, size = 14 }: { app: string; size?: number }) {
  switch (app) {
    case "discord":
      return <DiscordSvgIcon size={size} />;
    case "whatsapp":
      return <WhatsAppSvgIcon size={size} />;
    case "telegram":
      return <TelegramSvgIcon size={size} />;
    case "slack":
      return <SlackSvgIcon size={size} />;
    case "mail":
      return <MailSvgIcon size={size} />;
    case "browser":
      return <BrowserSvgIcon size={size} />;
    default:
      return <BellSvgIcon size={size} />;
  }
}

export function NotificationAppBadge({
  app,
  size = 24,
  iconSize,
  pulse = false,
  className = "",
}: {
  app: string;
  size?: number;
  iconSize?: number;
  pulse?: boolean;
  className?: string;
}) {
  const brand = getNotificationBrand(app);
  const style = {
    width: `${size}px`,
    height: `${size}px`,
    "--notif-color": brand.color,
    "--notif-bg": brand.bg,
    "--notif-border": brand.border,
    "--notif-glow": brand.glow,
  } as CSSProperties;

  return (
    <div
      className={`notif-svg-badge ${pulse ? "is-pulsing" : ""} ${className}`}
      style={style}
    >
      <AppSvgGlyph app={app} size={iconSize ?? Math.round(size * 0.58)} />
    </div>
  );
}
