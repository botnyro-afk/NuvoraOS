import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

type Props = {
  id: string;
  title: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
};

const KEY = "nuvoraos-settings-section-";

export function SettingSection({ id, title, defaultOpen = false, children }: Props) {
  const [open, setOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(KEY + id);
      return saved === null ? defaultOpen : saved === "1";
    } catch {
      return defaultOpen;
    }
  });

  useEffect(() => {
    const onOpen = (e: Event) => {
      if ((e as CustomEvent<string>).detail === id) {
        setOpen(true);
        try { localStorage.setItem(KEY + id, "1"); } catch { /* storage unavailable */ }
      }
    };
    window.addEventListener("nuvoraos-open-section", onOpen);
    return () => window.removeEventListener("nuvoraos-open-section", onOpen);
  }, [id]);

  const toggle = () => {
    setOpen((prev) => {
      try { localStorage.setItem(KEY + id, prev ? "0" : "1"); } catch { /* storage unavailable */ }
      return !prev;
    });
  };

  return (
    <div id={id} className={`setting-section${open ? "" : " collapsed"}`}>
      <button className="setting-group-label setting-section-header" onClick={toggle} aria-expanded={open}>
        <span>{title}</span>
        <ChevronDown size={14} strokeWidth={1.75} className="setting-section-chevron" />
      </button>
      {open && <div className="setting-group">{children}</div>}
    </div>
  );
}
