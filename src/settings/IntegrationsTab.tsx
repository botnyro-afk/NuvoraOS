import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Gamepad2, Plug } from "lucide-react";
import { SettingRow } from "./SettingRow";
import { SettingSection } from "./SettingSection";
import { useT } from "../i18n";

interface DiscordProfile {
  username: string;
  global_name: string | null;
  avatar_url: string | null;
}

/**
 * Discord Rich Presence controls: whether NuvoraOS shows up on the Discord
 * profile, with a live preview of the card.
 */
export function IntegrationsTab() {
  const t = useT();
  const [rpc, setRpc] = useState(() => localStorage.getItem("nuvoraos-discord-rpc") !== "false");
  const [profile, setProfile] = useState<DiscordProfile | null>(null);

  useEffect(() => {
    invoke<DiscordProfile | null>("discord_profile")
      .then(setProfile)
      .catch(() => {});
  }, []);

  const toggleRpc = () => {
    const next = !rpc;
    setRpc(next);
    localStorage.setItem("nuvoraos-discord-rpc", String(next));
    invoke("save_setting", { key: "nuvoraos-discord-rpc", value: String(next) }).catch(() => {});
    invoke("discord_rpc_set_enabled", { enabled: next }).catch(() => {});
  };

  return (
    <SettingSection id="integrations-discord" title={t("integrations.discord")} defaultOpen>
      <SettingRow icon={Gamepad2} label={t("integrations.rpc")} desc={t("integrations.rpc.desc")}>
        <label className="toggle-switch">
          <input type="checkbox" checked={rpc} onChange={toggleRpc} />
          <span className="slider"></span>
        </label>
      </SettingRow>
      <SettingRow icon={Plug} label={t("integrations.preview")} desc={t("integrations.preview.desc")} divider={false} stacked>
        <div className={`rpc-preview ${rpc ? "" : "is-off"}`}>
          <div className="rpc-preview-head">
            <span className="rpc-preview-app">NuvoraOS</span>
            <span className="rpc-preview-playing">{t("integrations.preview.playing")}</span>
          </div>
          <div className="rpc-preview-body">
            <div className="rpc-preview-art">N</div>
            <div className="rpc-preview-copy">
              <strong>{t("integrations.preview.details")}</strong>
              <span>{profile ? `@${profile.username}` : "Vice City"}</span>
              <small>{t("integrations.preview.elapsed")}</small>
            </div>
          </div>
          <button
            type="button"
            className="rpc-preview-btn"
            onClick={() => void openUrl("https://github.com/botnyro-afk/NuvoraOS/releases/latest").catch(() => {})}
          >
            {t("integrations.preview.download")}
          </button>
        </div>
      </SettingRow>
    </SettingSection>
  );
}
