import { Bell, BellOff, Trash2, ChevronLeft } from "lucide-react";
import { useT } from "../i18n";

export interface NotchNotifItem {
  id: number;
  app: string;
  title: string;
  body: string;
  at: number;
}

/** iPhone-style stack of received notifications, newest first. */
export function NotchNotificationCenter({
  items,
  onDismiss,
  onClear,
  onBack,
}: {
  items: NotchNotifItem[];
  onDismiss: (id: number) => void;
  onClear: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const time = (at: number) =>
    new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

  return (
    <div className="notif-center">
      <div className="notif-center-head">
        <button type="button" className="notif-center-back" onClick={onBack} aria-label={t("notifCenter.back")}>
          <ChevronLeft size={15} strokeWidth={2} />
        </button>
        <span className="notif-center-title">{t("notifCenter.title")}</span>
        {items.length > 0 && (
          <button type="button" className="notif-center-clear" onClick={onClear}>
            <Trash2 size={12} strokeWidth={1.9} />
            {t("notifCenter.clear")}
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="notif-center-empty">
          <BellOff size={22} strokeWidth={1.6} />
          <p>{t("notifCenter.empty")}</p>
        </div>
      ) : (
        <div className="notif-center-list">
          {items.map((item) => (
            <article key={item.id} className="notif-card">
              <div className="notif-card-head">
                <span className="notif-card-app">
                  <Bell size={10} strokeWidth={2.2} />
                  {item.app}
                </span>
                <span className="notif-card-time">{time(item.at)}</span>
                <button
                  type="button"
                  className="notif-card-x"
                  onClick={() => onDismiss(item.id)}
                  aria-label={t("notifCenter.dismiss")}
                >
                  ×
                </button>
              </div>
              {item.title && <strong className="notif-card-title">{item.title}</strong>}
              {item.body && <p className="notif-card-body">{item.body}</p>}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

/** Reads the persisted history; a corrupt value is an empty list. */
export function parseNotifHistory(raw: string | null): NotchNotifItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is NotchNotifItem => {
      if (!item || typeof item !== "object") return false;
      const value = item as Partial<NotchNotifItem>;
      return typeof value.id === "number" && typeof value.app === "string" && typeof value.at === "number";
    });
  } catch {
    return [];
  }
}
