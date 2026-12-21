export type DesktopWidgetId =
  | "clock"
  | "weather"
  | "system"
  | "media"
  | "note"
  | "water"
  | "calendar"
  | "pomodoro"
  | "prayer";

export interface WidgetPlacement {
  x: number;
  y: number;
  pinned?: boolean;
  locked?: boolean;
}

export interface DesktopWidgetsState {
  enabled: string[];
  positions: Record<string, WidgetPlacement>;
}

export interface DesktopWidgetSpec {
  id: DesktopWidgetId;
  titleKey: string;
  width: number;
  height: number;
}

export const DESKTOP_WIDGETS: readonly DesktopWidgetSpec[] = [
  { id: "clock", titleKey: "widget.clock", width: 232, height: 124 },
  { id: "weather", titleKey: "widget.weather", width: 232, height: 126 },
  { id: "system", titleKey: "widget.system", width: 248, height: 146 },
  { id: "media", titleKey: "widget.media", width: 272, height: 114 },
  { id: "note", titleKey: "widget.note", width: 240, height: 182 },
  { id: "water", titleKey: "widget.water", width: 238, height: 134 },
  { id: "calendar", titleKey: "widget.calendar", width: 242, height: 204 },
  { id: "pomodoro", titleKey: "widget.pomodoro", width: 238, height: 138 },
  { id: "prayer", titleKey: "widget.prayer", width: 244, height: 154 },
] as const;

export const DESKTOP_WIDGET_IDS = new Set<string>(DESKTOP_WIDGETS.map((w) => w.id));

export function isDesktopWidgetId(value: string | null): value is DesktopWidgetId {
  return !!value && DESKTOP_WIDGET_IDS.has(value);
}

export interface WaterSyncPayload {
  day: string;
  ml: number;
  goal: number;
  cupMl: number;
  streak: number;
}
