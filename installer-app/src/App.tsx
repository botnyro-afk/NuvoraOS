import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Minus, X, FolderOpen, CheckCircle2, AlertTriangle, MessageSquareText, User, Users, Check } from "lucide-react";
import {
  type InitialState,
  type ProgressPayload,
  getInitialState,
  pickInstallDir,
  needsElevation,
  relaunchElevated,
  startInstall,
  launchApp,
  openInstallFolder,
  startUninstall,
  openUrl,
  minimizeWindow,
  closeWindow,
  onInstallProgress,
  onUninstallProgress,
} from "./lib/api";

type Screen =
  | "loading"
  | "welcome"
  | "options"
  | "installing"
  | "finish"
  | "uninstall-confirm"
  | "uninstalling"
  | "uninstall-done"
  | "error";

const MIN_FEEDBACK_CHARS = 10;

const FEEDBACK_REASONS = [
  "Found a bug",
  "Missing a feature I need",
  "Switching to something else",
  "Other",
];

const screenVariants = {
  initial: { opacity: 0, y: 14, filter: "blur(6px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)" },
  exit: { opacity: 0, y: -10, filter: "blur(6px)" },
};

const transition = { duration: 0.32, ease: [0.32, 0.72, 0, 1] as const };

function TitleBar({ title }: { title: string }) {
  return (
    <div className="topbar" data-tauri-drag-region>
      <span className="topbar-title" data-tauri-drag-region>{title}</span>
      <div className="topbar-buttons">
        <button className="chrome-btn" onClick={() => minimizeWindow()} title="Minimize">
          <Minus size={12} strokeWidth={2} />
        </button>
        <button className="chrome-btn chrome-btn-close" onClick={() => closeWindow()} title="Close">
          <X size={12} strokeWidth={2} />
        </button>
      </div>
    </div>
  );
}

function Background() {
  return (
    <div className="bg" aria-hidden>
      <div className="bg-glow bg-glow-a" />
      <div className="bg-glow bg-glow-b" />
    </div>
  );
}

function Logo({ size = 64, idle = false }: { size?: number; idle?: boolean }) {
  return (
    <motion.div
      className={`app-icon ${idle ? "app-icon-idle" : ""}`}
      style={{ width: size, height: size }}
      initial={{ opacity: 0, scale: 0.7 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ type: "spring", stiffness: 220, damping: 18 }}
    >
      <img src="/nuvoraos.png" alt="NuvoraOS" width={size} height={size} draggable={false} />
    </motion.div>
  );
}

function ProgressBar({ percent }: { percent: number }) {
  return (
    <div className="progress-track">
      <motion.div
        className="progress-fill"
        animate={{ width: `${Math.round(percent * 100)}%` }}
        transition={{ type: "spring", stiffness: 120, damping: 20 }}
      >
        <div className="progress-shimmer" />
      </motion.div>
    </div>
  );
}

function PrimaryButton(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { className = "", ...rest } = props;
  return (
    <motion.button
      whileHover={{ scale: 1.02 }}
      whileTap={{ scale: 0.97 }}
      className={`btn btn-primary ${className}`}
      {...(rest as any)}
    />
  );
}

function SecondaryButton(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { className = "", ...rest } = props;
  return (
    <motion.button
      whileHover={{ scale: 1.02 }}
      whileTap={{ scale: 0.97 }}
      className={`btn btn-secondary ${className}`}
      {...(rest as any)}
    />
  );
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <label className="toggle-row">
      <span className="toggle-label">{label}</span>
      <span
        className={`toggle-track ${checked ? "on" : ""}`}
        role="switch"
        aria-checked={checked}
        tabIndex={0}
        onClick={() => onChange(!checked)}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            onChange(!checked);
          }
        }}
      >
        <motion.span
          className="toggle-thumb"
          animate={{ x: checked ? 17 : 0 }}
          transition={{ type: "spring", stiffness: 500, damping: 32 }}
        />
      </span>
    </label>
  );
}

function buildFeedbackUrl(reason: string, comment: string, appVersion: string): string {
  const params = new URLSearchParams({
    template: "uninstall_feedback.yml",
    title: `Uninstall feedback: ${reason}`,
    reason,
    comment: comment.trim(),
    version: appVersion || "unknown",
  });
  return `https://github.com/botnyro-afk/NuvoraOS/issues/new?${params.toString()}`;
}

export default function App() {
  const [screen, setScreen] = useState<Screen>("loading");
  const [state, setState] = useState<InitialState | null>(null);
  const [installDir, setInstallDir] = useState("");
  const [allUsers, setAllUsers] = useState(false);
  const [desktopShortcut, setDesktopShortcut] = useState(true);
  const [dirTouched, setDirTouched] = useState(false);
  const [progress, setProgress] = useState<ProgressPayload>({ stage: "", percent: 0, message: "" });
  const [exePath, setExePath] = useState("");
  const [launchNow, setLaunchNow] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [feedbackReason, setFeedbackReason] = useState<string | null>(null);
  const [feedbackComment, setFeedbackComment] = useState("");
  const [feedbackSent, setFeedbackSent] = useState(false);
  const autoStarted = useRef(false);

  useEffect(() => {
    getInitialState().then((s) => {
      setState(s);
      if (s.uninstallMode) {
        if (s.autoUninstall) {
          if (!autoStarted.current) {
            autoStarted.current = true;
            handleConfirmUninstall(true);
          }
        } else {
          setScreen("uninstall-confirm");
        }
        return;
      }
      const dir = s.prefillInstallDir ?? s.defaultInstallDirUser;
      setInstallDir(dir);
      setAllUsers(s.prefillAllUsers);
      setDesktopShortcut(s.prefillDesktopShortcut);
      if (s.autoInstall && !autoStarted.current) {
        autoStarted.current = true;
        setScreen("installing");
        runInstall(dir, s.prefillAllUsers, s.prefillDesktopShortcut);
      } else {
        setScreen("welcome");
      }
    }).catch((e) => {
      setErrorMsg(String(e));
      setScreen("error");
    });
  }, []);

  const handleToggleAllUsers = (next: boolean) => {
    setAllUsers(next);
    if (!dirTouched && state) {
      setInstallDir(next ? state.defaultInstallDirAllUsers : state.defaultInstallDirUser);
    }
  };

  const handleBrowse = async () => {
    const picked = await pickInstallDir(installDir).catch(() => null);
    if (picked) {
      setInstallDir(picked);
      setDirTouched(true);
    }
  };

  const runInstall = async (dir: string, forAllUsers: boolean, withDesktopShortcut: boolean) => {
    const unlisten = await onInstallProgress((p) => setProgress(p));
    try {
      const exe = await startInstall(dir, forAllUsers, withDesktopShortcut);
      setExePath(exe);
      setScreen("finish");
    } catch (err) {
      setErrorMsg(String(err));
      setScreen("error");
    } finally {
      unlisten();
    }
  };

  const handleInstallClick = async () => {
    if (allUsers) {
      const elevationNeeded = await needsElevation(true).catch(() => false);
      if (elevationNeeded) {
        try {
          await relaunchElevated(installDir, allUsers, desktopShortcut);
        } catch (err) {
          setErrorMsg("Admin permission was not granted, so an all-users install can't continue.");
          setScreen("error");
        }
        return;
      }
    }
    setScreen("installing");
    setProgress({ stage: "starting", percent: 0, message: "Starting..." });
    runInstall(installDir, allUsers, desktopShortcut);
  };

  const handleFinish = async () => {
    if (launchNow && exePath) {
      await launchApp(exePath).catch(() => {});
    }
    closeWindow();
  };

  const handleConfirmUninstall = async (autoClose?: boolean) => {
    setScreen("uninstalling");
    const unlisten = await onUninstallProgress((p) => setProgress(p));
    try {
      await startUninstall();
      setScreen("uninstall-done");
      if (autoClose ?? state?.autoUninstall) {
        // The file cleanup runs in a detached PowerShell that waits for this
        // process to exit before it can delete uninstall.exe. A silent
        // uninstall must therefore close itself instead of sitting on the
        // "done" screen.
        window.setTimeout(() => closeWindow(), 300);
      }
    } catch (err) {
      setErrorMsg(String(err));
      setScreen("error");
    } finally {
      unlisten();
    }
  };

  const handleSendFeedback = async () => {
    if (!feedbackReason) return;
    const url = buildFeedbackUrl(feedbackReason, feedbackComment, state?.appVersion ?? "");
    await openUrl(url).catch(() => {});
    setFeedbackSent(true);
  };

  const version = state?.appVersion ? `v${state.appVersion}` : "";

  return (
    <div className="installer-window">
      <Background />
      <TitleBar title={screen.startsWith("uninstall") ? "Uninstall NuvoraOS" : "NuvoraOS Setup"} />
      <div className="content">
        <AnimatePresence mode="wait">
          {screen === "loading" && (
            <motion.div key="loading" className="screen centered muted" transition={transition} {...screenVariants}>
              Loading…
            </motion.div>
          )}

          {screen === "welcome" && (
            <motion.div key="welcome" className="screen" transition={transition} {...screenVariants}>
              <div className="stage hello-stage">
                <Logo size={84} idle />
                <h1 className="hello-word">Hello</h1>
                <p className="hello-sub">Welcome to NuvoraOS{version ? ` ${version}` : ""}</p>
              </div>
              <div className="bottom">
                <p className="legal">
                  Free software under the GPLv3. The licence, third-party notices, sale
                  terms and privacy policy are installed next to NuvoraOS.
                </p>
                <div className="bottom-row">
                  <PrimaryButton className="wide" onClick={() => setScreen("options")}>
                    Continue
                  </PrimaryButton>
                </div>
              </div>
            </motion.div>
          )}

          {screen === "options" && (
            <motion.div key="options" className="screen" transition={transition} {...screenVariants}>
              <div className="stage stage-top">
                <div className="page-head">
                  <h1>Set up NuvoraOS</h1>
                  <p className="muted">Choose how it should be installed on this PC.</p>
                </div>

                <div className="group">
                  <button
                    type="button"
                    className={`group-row selectable ${!allUsers ? "selected" : ""}`}
                    onClick={() => handleToggleAllUsers(false)}
                  >
                    <span className="group-icon"><User size={16} strokeWidth={1.8} /></span>
                    <span className="group-copy">
                      <span className="group-title">Just me</span>
                      <span className="group-sub">Installs for your account only, no admin needed</span>
                    </span>
                    <span className="check-mark">{!allUsers && <Check size={15} strokeWidth={2.4} />}</span>
                  </button>
                  <div className="group-sep" />
                  <button
                    type="button"
                    className={`group-row selectable ${allUsers ? "selected" : ""}`}
                    onClick={() => handleToggleAllUsers(true)}
                  >
                    <span className="group-icon"><Users size={16} strokeWidth={1.8} /></span>
                    <span className="group-copy">
                      <span className="group-title">All users</span>
                      <span className="group-sub">Available to everyone on this PC, requires admin</span>
                    </span>
                    <span className="check-mark">{allUsers && <Check size={15} strokeWidth={2.4} />}</span>
                  </button>
                </div>

                <div className="group-label">Install location</div>
                <div className="group group-row path-row">
                  <input
                    className="path-input"
                    value={installDir}
                    onChange={(e) => { setInstallDir(e.target.value); setDirTouched(true); }}
                  />
                  <button className="icon-btn" onClick={handleBrowse} title="Browse">
                    <FolderOpen size={15} strokeWidth={1.8} />
                  </button>
                </div>

                <div className="group">
                  <div className="group-row">
                    <span className="group-title">Create a desktop shortcut</span>
                    <Toggle
                      checked={desktopShortcut}
                      onChange={setDesktopShortcut}
                      label=""
                    />
                  </div>
                </div>
              </div>
              <div className="bottom">
                <div className="bottom-row">
                  <SecondaryButton onClick={() => setScreen("welcome")}>Back</SecondaryButton>
                  <PrimaryButton onClick={handleInstallClick}>Install</PrimaryButton>
                </div>
              </div>
            </motion.div>
          )}

          {screen === "installing" && (
            <motion.div key="installing" className="screen centered" transition={transition} {...screenVariants}>
              <Logo size={96} idle />
              <div className="progress-wrap">
                <ProgressBar percent={progress.percent} />
                <p className="muted progress-message">{progress.message || "Installing…"}</p>
              </div>
              <p className="caption">This only takes a moment.</p>
            </motion.div>
          )}

          {screen === "finish" && (
            <motion.div key="finish" className="screen centered" transition={transition} {...screenVariants}>
              <motion.div
                className="done-badge"
                initial={{ scale: 0.5, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: "spring", stiffness: 260, damping: 16 }}
              >
                <CheckCircle2 size={34} strokeWidth={2} />
              </motion.div>
              <h1>NuvoraOS is installed</h1>
              <p className="muted">Setup finished successfully.</p>
              <div className="group launch-group">
                <div className="group-row">
                  <span className="group-title">Launch NuvoraOS now</span>
                  <Toggle checked={launchNow} onChange={setLaunchNow} label="" />
                </div>
              </div>
              <div className="bottom-row push-bottom">
                <SecondaryButton onClick={() => openInstallFolder(installDir)}>
                  Open folder
                </SecondaryButton>
                <PrimaryButton onClick={handleFinish}>
                  {launchNow ? "Launch NuvoraOS" : "Finish"}
                </PrimaryButton>
              </div>
            </motion.div>
          )}

          {screen === "uninstall-confirm" && (
            <motion.div key="uninstall-confirm" className="screen centered" transition={transition} {...screenVariants}>
              <Logo size={84} idle />
              <h1>Uninstall NuvoraOS?</h1>
              <p className="muted center-text">
                This will remove NuvoraOS and its shortcuts from this computer.
              </p>
              <div className="bottom-row push-bottom">
                <SecondaryButton onClick={() => closeWindow()}>Cancel</SecondaryButton>
                <PrimaryButton className="destructive" onClick={() => handleConfirmUninstall()}>
                  Uninstall
                </PrimaryButton>
              </div>
            </motion.div>
          )}

          {screen === "uninstalling" && (
            <motion.div key="uninstalling" className="screen centered" transition={transition} {...screenVariants}>
              <Logo size={96} idle />
              <div className="progress-wrap">
                <ProgressBar percent={progress.percent} />
                <p className="muted progress-message">{progress.message || "Uninstalling…"}</p>
              </div>
            </motion.div>
          )}

          {screen === "uninstall-done" && (
            <motion.div key="uninstall-done" className="screen centered feedback-screen" transition={transition} {...screenVariants}>
              <motion.div
                className="done-badge"
                initial={{ scale: 0.5, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: "spring", stiffness: 260, damping: 16 }}
              >
                <CheckCircle2 size={30} strokeWidth={2} />
              </motion.div>
              <h1>NuvoraOS has been uninstalled</h1>

              {!feedbackSent ? (
                <>
                  <p className="muted feedback-prompt">
                    <MessageSquareText size={13} strokeWidth={1.75} /> Mind telling us why? Totally optional.
                  </p>
                  <div className="reason-chips">
                    {FEEDBACK_REASONS.map((r) => (
                      <button
                        key={r}
                        className={`chip ${feedbackReason === r ? "chip-selected" : ""}`}
                        onClick={() => setFeedbackReason(r)}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                  <div className={`feedback-textarea-reveal ${feedbackReason ? "open" : ""}`}>
                    <div className="feedback-textarea-wrap">
                      <textarea
                        className="feedback-textarea"
                        placeholder="Tell us what went wrong (at least 10 characters)"
                        value={feedbackComment}
                        onChange={(e) => setFeedbackComment(e.target.value)}
                      />
                    </div>
                  </div>
                  <p className="muted feedback-note">
                    Clicking "Send feedback" opens a pre-filled GitHub issue in your browser — you'll see
                    exactly what's submitted before it sends. Nothing is sent automatically.
                  </p>
                  <div className="bottom-row push-bottom">
                    <SecondaryButton onClick={() => closeWindow()}>Skip</SecondaryButton>
                    <PrimaryButton disabled={!feedbackReason || feedbackComment.trim().length < MIN_FEEDBACK_CHARS} onClick={handleSendFeedback}>
                      Send feedback
                    </PrimaryButton>
                  </div>
                </>
              ) : (
                <>
                  <p className="muted center-text">Thanks — your browser should have opened to finish sending it.</p>
                  <div className="bottom-row push-bottom">
                    <PrimaryButton onClick={() => closeWindow()}>Close</PrimaryButton>
                  </div>
                </>
              )}
            </motion.div>
          )}

          {screen === "error" && (
            <motion.div key="error" className="screen centered" transition={transition} {...screenVariants}>
              <div className="error-badge"><AlertTriangle size={30} strokeWidth={2} /></div>
              <h1>Something went wrong</h1>
              <p className="muted center-text">{errorMsg}</p>
              <div className="bottom-row push-bottom">
                <PrimaryButton onClick={() => closeWindow()}>Close</PrimaryButton>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
