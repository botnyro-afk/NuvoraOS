import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Cat } from "lucide-react";
import { SettingSection } from "./SettingSection";
import { SettingRow } from "./SettingRow";
import { useT } from "../i18n";

const KEY = "nectar-bongocat-enabled";

export function PetTab() {
  const t = useT();
  const [enabled, setEnabled] = useState(() => localStorage.getItem(KEY) === "true");

  const toggle = (value: boolean) => {
    setEnabled(value);
    localStorage.setItem(KEY, String(value));
    invoke("save_setting", { key: KEY, value: String(value) }).catch(console.error);
  };

  return (
    <SettingSection id="pet-main" title={t("pet.group")} defaultOpen>
      <SettingRow icon={Cat} label={t("pet.enable")} desc={t("pet.enable.desc")}>
        <label className="toggle-switch">
          <input type="checkbox" checked={enabled} onChange={(e) => toggle(e.target.checked)} />
          <span className="slider"></span>
        </label>
      </SettingRow>
      <SettingRow icon={Cat} label={t("pet.hint")} desc={t("pet.hint.desc")} divider={false} />
    </SettingSection>
  );
}
