import { motion, AnimatePresence } from "framer-motion";
import { Bell, ExternalLink, Trash2, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useT } from "../i18n";
import {
  getNotificationBrand,
  NotificationAppBadge,
  DiscordSvgIcon,
  WhatsAppSvgIcon,
} from "./NotificationIcons";

export interface NotchNotification {
  id: string;
  app: string;
  appName: string;
  sender: string;
  title: string;
  body: string;
  timestamp: number;
  unreadCount: number;
  hwnd?: number | null;
  appId: string;
  source: string;
}

function formatRelativeAge(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return "now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

/**
 * Compact Dynamic Island left-wing indicator when unread notifications exist
 * outside the active live pulse window.
 */
export function NotificationWing({
  items,
  onClick,
  compact = false,
}: {
  items: NotchNotification[];
  onClick: () => void;
  compact?: boolean;
}) {
  if (items.length === 0) return null;

  // Show 1 compact badge during music mode, or up to 2 distinct app SVG badges in status mode
  const maxIcons = compact ? 1 : 2;
  const uniqueApps: NotchNotification[] = [];
  for (const n of items) {
    if (!uniqueApps.some((u) => u.app === n.app)) {
      uniqueApps.push(n);
    }
    if (uniqueApps.length >= maxIcons) break;
  }

  return (
    <motion.button
      type="button"
      className="notif-wing-btn"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      initial={{ scale: 0.75, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      exit={{ scale: 0.75, opacity: 0 }}
      transition={{ type: "spring", stiffness: 520, damping: 24 }}
      title={`${items[0].appName}: ${items[0].sender}`}
    >
      <div className="notif-wing-stack">
        {uniqueApps.map((item) => (
          <NotificationAppBadge
            key={item.app}
            app={item.app}
            size={compact ? 18 : 20}
            iconSize={compact ? 11 : 12}
            pulse={item.id === items[0].id}
          />
        ))}
      </div>
    </motion.button>
  );
}

/**
 * Dynamic Island right-wing unread count pill (balances the left SVG badge in collapsed pill mode).
 */
export function NotificationRightBadge({
  items,
  onClick,
}: {
  items: NotchNotification[];
  onClick: () => void;
}) {
  if (items.length === 0) return null;
  const brand = getNotificationBrand(items[0].app);
  const totalUnread = items.reduce((sum, n) => sum + Math.max(1, n.unreadCount || 1), 0);

  return (
    <motion.button
      type="button"
      className="notif-count-pill"
      style={{
        color: brand.color,
        borderColor: brand.border,
        background: brand.bg,
      }}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      initial={{ scale: 0.7, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      exit={{ scale: 0.7, opacity: 0 }}
      transition={{ type: "spring", stiffness: 500, damping: 26 }}
    >
      <span className="notif-live-dot" style={{ background: brand.color }} />
      <span>{totalUnread > 99 ? "99+" : totalUnread}</span>
    </motion.button>
  );
}

/**
 * Animated iPhone Dynamic Island incoming alert banner inside `.main-row` when a fresh notification arrives.
 */
export function NotificationPulseBanner({
  notification,
  onOpen,
  onExpand,
}: {
  notification: NotchNotification;
  onOpen: (n: NotchNotification) => void;
  onExpand: () => void;
}) {
  const brand = getNotificationBrand(notification.app);

  return (
    <motion.div
      key={`notif-pulse-${notification.id}`}
      className="notif-pulse-banner"
      initial={{ opacity: 0, scale: 0.92, filter: "blur(5px)" }}
      animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
      exit={{ opacity: 0, scale: 0.94, filter: "blur(4px)" }}
      transition={{ type: "spring", stiffness: 460, damping: 32 }}
      onClick={(e) => {
        e.stopPropagation();
        onExpand();
      }}
    >
      <NotificationAppBadge app={notification.app} size={24} iconSize={14} pulse />
      <div className="notif-pulse-copy">
        <div className="notif-pulse-top">
          <span className="notif-pulse-sender">{notification.sender}</span>
          <span className="notif-pulse-app" style={{ color: brand.color }}>
            {notification.appName}
          </span>
        </div>
        {notification.body && (
          <span className="notif-pulse-body">{notification.body}</span>
        )}
      </div>
      <button
        type="button"
        className="notif-pulse-open"
        style={{ color: brand.color, borderColor: brand.border, background: brand.bg }}
        onClick={(e) => {
          e.stopPropagation();
          onOpen(notification);
        }}
        title={notification.appName}
      >
        <ExternalLink size={11} strokeWidth={2.4} />
      </button>
    </motion.div>
  );
}

/**
 * Expanded Dynamic Island notification card / list (`nectarMode === 'notifications'`).
 */
export function NotificationPanel({
  items,
  onOpenApp,
  onDismiss,
  onClearAll,
}: {
  items: NotchNotification[];
  onOpenApp: (n: NotchNotification) => void;
  onDismiss: (id: string) => void;
  onClearAll: () => void;
}) {
  const t = useT();

  return (
    <div className="notif-panel" onClick={(e) => e.stopPropagation()}>
      <div className="notif-panel-header">
        <div className="notif-panel-title-group">
          <Bell size={13} strokeWidth={2.2} className="notif-header-icon" />
          <span className="notif-panel-title">{t("notch.notifications")}</span>
          {items.length > 0 && (
            <span className="notif-header-count">{items.length}</span>
          )}
        </div>
        <div className="notif-panel-header-actions">
          <button
            type="button"
            className="notif-header-btn"
            onClick={() => invoke("open_notification_center").catch(() => {})}
            title={t("notch.notifications.winCenter")}
          >
            Windows
          </button>
          {items.length > 0 && (
            <button
              type="button"
              className="notif-header-btn danger"
              onClick={onClearAll}
              title={t("notch.notifications.clearAll")}
            >
              <Trash2 size={11} />
              <span>{t("notch.notifications.clearAll")}</span>
            </button>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="notif-empty">
          <Bell size={18} strokeWidth={1.8} />
          <span>{t("notch.notifications.empty")}</span>
          <div className="cc-quick-apps-row" style={{ maxWidth: 240, marginTop: 4 }}>
            <button
              type="button"
              className="cc-quick-app-btn discord"
              onClick={() => invoke("send_test_notification", { kind: "discord" }).catch(() => {})}
            >
              <span className="cc-quick-app-badge discord">
                <DiscordSvgIcon size={12} />
              </span>
              <span>Discord</span>
            </button>
            <button
              type="button"
              className="cc-quick-app-btn whatsapp"
              onClick={() => invoke("send_test_notification", { kind: "whatsapp" }).catch(() => {})}
            >
              <span className="cc-quick-app-badge whatsapp">
                <WhatsAppSvgIcon size={12} />
              </span>
              <span>WhatsApp</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="notif-list cv-list">
          <AnimatePresence initial={false}>
            {items.map((item) => {
              const brand = getNotificationBrand(item.app);
              return (
                <motion.div
                  key={item.id}
                  layout
                  initial={{ opacity: 0, y: -6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, x: 18, scale: 0.95 }}
                  transition={{ type: "spring", stiffness: 450, damping: 30 }}
                  className="notif-card"
                  style={{
                    borderColor: brand.border,
                  }}
                  onClick={() => onOpenApp(item)}
                >
                  <NotificationAppBadge app={item.app} size={32} iconSize={18} />
                  <div className="notif-card-content">
                    <div className="notif-card-meta">
                      <span className="notif-card-sender">{item.sender}</span>
                      <span
                        className="notif-card-app"
                        style={{ color: brand.color, background: brand.bg }}
                      >
                        {item.appName}
                      </span>
                      <span className="notif-card-age">{formatRelativeAge(item.timestamp)}</span>
                    </div>
                    {item.body && (
                      <div className="notif-card-body">{item.body}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="notif-card-dismiss"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDismiss(item.id);
                    }}
                    title={t("notch.notifications.dismiss")}
                  >
                    <X size={12} strokeWidth={2.4} />
                  </button>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
