import { useState, type FormEvent } from "react";
import { Crown, KeyRound, X } from "lucide-react";
import { activateLicense } from "../license";
import { useT } from "../i18n";

export function ProBadge({ small = false }: { small?: boolean }) {
  return (
    <span className={`pro-badge ${small ? "pro-badge--small" : ""}`}>
      <Crown size={small ? 9 : 10} strokeWidth={2.2} />
      <span>PRO</span>
    </span>
  );
}

interface ProLicenseModalProps {
  open: boolean;
  onClose: () => void;
  onActivated?: () => void;
}

export function ProLicenseModal({ open, onClose, onActivated }: ProLicenseModalProps) {
  const t = useT();
  const [keyInput, setKeyInput] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = keyInput.trim();
    if (!trimmed) {
      setError(t("pro.error.empty"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await activateLicense(trimmed);
      setKeyInput("");
      onActivated?.();
      onClose();
    } catch (err) {
      setError(typeof err === "string" ? err : (err as Error)?.message || t("pro.error.invalid"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pro-modal-backdrop" onClick={onClose}>
      <div className="pro-modal" onClick={(e) => e.stopPropagation()}>
        <button className="pro-modal-close" onClick={onClose} aria-label="Close">
          <X size={15} strokeWidth={1.75} />
        </button>

        <div className="pro-modal-header">
          <div className="pro-modal-icon">
            <Crown size={20} strokeWidth={1.75} />
          </div>
          <div className="pro-modal-title-row">
            <h3>{t("pro.modal.title")}</h3>
            <ProBadge />
          </div>
          <p className="pro-modal-desc">{t("pro.modal.desc")}</p>
        </div>

        <form onSubmit={handleSubmit} className="pro-modal-form">
          <div className="pro-key-input-wrap">
            <KeyRound size={14} strokeWidth={1.75} className="pro-key-icon" />
            <input
              type="text"
              className="pro-key-input"
              placeholder="NUVORA-XXXX-XXXX-XXXX-XXXX-XXXX"
              value={keyInput}
              onChange={(e) => {
                setKeyInput(e.target.value);
                if (error) setError("");
              }}
              autoFocus
              spellCheck={false}
            />
          </div>
          {error && <p className="pro-error-text">{error}</p>}
          <div className="pro-modal-actions">
            <button type="button" className="pro-btn pro-btn-secondary" onClick={onClose}>
              {t("pro.cancel")}
            </button>
            <button type="submit" className="pro-btn pro-btn-primary" disabled={busy}>
              {busy ? t("pro.activating") : t("pro.activate")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
