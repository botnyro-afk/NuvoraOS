import type { ComponentType, SVGProps } from "react";

// One definition, shared with the notch and the widget picker (see
// `widgetCatalog.ts`) so the three copies cannot drift apart.
export type { WidgetConfig } from "../widgetCatalog";

export interface MonitorInfo {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  is_primary: boolean;
}

export type MonitorMode = "primary" | "all" | "specific";

export type SettingsTab = "general" | "appearance" | "store" | "account" | "notifications" | "integrations" | "notch" | "dock" | "overlays" | "about" | "calendar-sync";

export interface SettingRowProps {
  icon: ComponentType<SVGProps<SVGSVGElement> & { size?: number; strokeWidth?: number }>;
  label: string;
  desc?: string;
  action?: boolean;
  danger?: boolean;
  divider?: boolean;
  stacked?: boolean;
  onClick?: () => void;
  children?: React.ReactNode;
}
