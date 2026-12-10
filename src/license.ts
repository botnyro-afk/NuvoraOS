import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface LicenseStatus {
  isPro: boolean;
  tier?: string;
  maskedKey?: string;
}

const DEFAULT_STATUS: LicenseStatus = { isPro: false };

export async function getLicenseState(): Promise<LicenseStatus> {
  return invoke<LicenseStatus>("get_license_state").catch(() => DEFAULT_STATUS);
}

export async function activateLicense(key: string): Promise<LicenseStatus> {
  return invoke<LicenseStatus>("activate_license", { key });
}

export async function deactivateLicense(): Promise<LicenseStatus> {
  return invoke<LicenseStatus>("deactivate_license");
}

export function useLicense() {
  const [license, setLicense] = useState<LicenseStatus>(DEFAULT_STATUS);

  useEffect(() => {
    let active = true;
    getLicenseState().then((s) => {
      if (active) setLicense(s);
    });

    const unlistenPromise = listen<LicenseStatus>("license-changed", (event) => {
      if (active) setLicense(event.payload);
    });

    return () => {
      active = false;
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  return {
    license,
    isPro: license.isPro,
    activate: activateLicense,
    deactivate: deactivateLicense,
  };
}
