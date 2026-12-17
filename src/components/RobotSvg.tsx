import { motion } from "framer-motion";

export type RobotState = "idle" | "scanning" | "sorting" | "done";

/**
 * Compact Robot icon matching NuvoraOS's vector nav/button style.
 */
export function RobotIcon({ size = 16, strokeWidth = 2 }: { size?: number; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 8V4H8" />
      <rect width="16" height="12" x="4" y="8" rx="2" />
      <path d="M2 14h2" />
      <path d="M20 14h2" />
      <path d="M9 13v2" />
      <path d="M15 13v2" />
    </svg>
  );
}

/**
 * Animated Robot Sorting Machine SVG scene combining robot assistant, spinning automation cog,
 * laser scanner visor, robotic sorting arms, and floating category folders.
 */
export function RobotSortingMachineSvg({ state }: { state: RobotState }) {
  const isSorting = state === "sorting";
  const isScanning = state === "scanning";
  const isDone = state === "done";

  const accent = isDone ? "#32D74B" : isSorting ? "#38BDF8" : isScanning ? "#A78BFA" : "#60A5FA";

  return (
    <div className={`robot-machine-stage state-${state}`}>
      <svg
        width="128"
        height="96"
        viewBox="0 0 128 96"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="robot-machine-svg"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="robotAura" cx="50%" cy="48%" r="50%">
            <stop offset="0%" stopColor={accent} stopOpacity="0.34" />
            <stop offset="100%" stopColor={accent} stopOpacity="0" />
          </radialGradient>
          <linearGradient id="robotBodyGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#262B38" />
            <stop offset="100%" stopColor="#141821" />
          </linearGradient>
        </defs>

        {/* Background radial glow */}
        <circle cx="64" cy="48" r="46" fill="url(#robotAura)" />

        {/* Rotating industrial cog behind shoulder */}
        <motion.g
          style={{ originX: "27px", originY: "52px" }}
          animate={{ rotate: 360 }}
          transition={{
            duration: isSorting ? 1.6 : isScanning ? 2.6 : 9,
            repeat: Infinity,
            ease: "linear",
          }}
        >
          <path
            d="M27 38.5l2.2 2.9 3.6-.5 1 3.5 3.4 1.3-.9 3.5 2.4 2.7-2.4 2.7.9 3.5-3.4 1.3-1 3.5-3.6-.5L27 65.5l-2.2-2.9-3.6.5-1-3.5-3.4-1.3.9-3.5-2.4-2.7 2.4-2.7-.9-3.5 3.4-1.3 1-3.5 3.6.5L27 38.5z"
            fill="rgba(255,255,255,0.06)"
            stroke="rgba(255,255,255,0.2)"
            strokeWidth="1.2"
          />
          <circle cx="27" cy="52" r="5" fill="#181C26" stroke={accent} strokeWidth="1.5" />
        </motion.g>

        {/* Conveyor / Folder Tray Base */}
        <rect x="20" y="79" width="88" height="7" rx="3.5" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />

        {/* Left & right mini sorted folder targets */}
        <motion.g
          animate={isSorting ? { y: [0, -4, 0], scale: [1, 1.07, 1] } : { y: 0, scale: 1 }}
          transition={{ duration: 0.7, repeat: isSorting ? Infinity : 0, repeatDelay: 0.2 }}
        >
          <path d="M10 66a2 2 0 0 1 2-2h6l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V66z" fill="rgba(88,101,242,0.28)" stroke="#7B86FF" strokeWidth="1.2" />
        </motion.g>
        <motion.g
          animate={isSorting ? { y: [0, -4, 0], scale: [1, 1.07, 1] } : { y: 0, scale: 1 }}
          transition={{ duration: 0.7, delay: 0.35, repeat: isSorting ? Infinity : 0, repeatDelay: 0.2 }}
        >
          <path d="M99 66a2 2 0 0 1 2-2h6l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V66z" fill="rgba(37,211,102,0.24)" stroke="#32E574" strokeWidth="1.2" />
        </motion.g>

        {/* Flying file particle during sorting */}
        {(isSorting || isScanning) && (
          <motion.rect
            x="60"
            y="62"
            width="8"
            height="10"
            rx="1.8"
            fill={accent}
            initial={{ x: -34, y: 0, opacity: 0 }}
            animate={{
              x: [-34, 0, 36],
              y: [-2, -16, -2],
              opacity: [0, 1, 0],
            }}
            transition={{ duration: 1.15, repeat: Infinity, ease: "easeInOut" }}
          />
        )}

        {/* Main Floating Robot Chasis */}
        <motion.g
          animate={
            isSorting
              ? { y: [0, -3, 0], rotate: [-1.5, 1.5, -1.5] }
              : { y: [0, -2.5, 0] }
          }
          transition={{ duration: isSorting ? 0.65 : 2.8, repeat: Infinity, ease: "easeInOut" }}
        >
          {/* Antenna */}
          <path d="M64 16v7" stroke="rgba(255,255,255,0.55)" strokeWidth="2" strokeLinecap="round" />
          <motion.circle
            cx="64"
            cy="14"
            r="3.4"
            fill={accent}
            animate={{ opacity: [0.55, 1, 0.55], scale: [0.9, 1.15, 0.9] }}
            transition={{ duration: isSorting ? 0.45 : 1.6, repeat: Infinity }}
          />

          {/* Side Ear Connectors */}
          <rect x="37" y="34" width="4" height="12" rx="2" fill="rgba(255,255,255,0.22)" />
          <rect x="87" y="34" width="4" height="12" rx="2" fill="rgba(255,255,255,0.22)" />

          {/* Left & Right Mechanical Sorting Arms */}
          <motion.path
            d="M41 58 L26 65"
            stroke="rgba(255,255,255,0.6)"
            strokeWidth="2.6"
            strokeLinecap="round"
            style={{ originX: "41px", originY: "58px" }}
            animate={isSorting ? { rotate: [0, 16, -8, 0] } : { rotate: 0 }}
            transition={{ duration: 0.7, repeat: isSorting ? Infinity : 0 }}
          />
          <motion.path
            d="M87 58 L102 65"
            stroke="rgba(255,255,255,0.6)"
            strokeWidth="2.6"
            strokeLinecap="round"
            style={{ originX: "87px", originY: "58px" }}
            animate={isSorting ? { rotate: [0, -16, 8, 0] } : { rotate: 0 }}
            transition={{ duration: 0.7, repeat: isSorting ? Infinity : 0 }}
          />

          {/* Robot Head */}
          <rect
            x="41"
            y="23"
            width="46"
            height="31"
            rx="10"
            fill="url(#robotBodyGrad)"
            stroke="rgba(255,255,255,0.24)"
            strokeWidth="1.5"
          />

          {/* Visor Screen */}
          <rect x="46.5" y="29" width="35" height="15" rx="6" fill="#0B0E14" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />

          {/* Robot Eyes / Smile */}
          {isDone ? (
            <>
              <path d="M53 36.5l2.5 2.5 4.5-4.5" stroke="#32D74B" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="72" cy="36.5" r="2.6" fill="#32D74B" />
            </>
          ) : (
            <>
              <motion.rect
                x="53"
                y="33.5"
                width="5.5"
                height="6"
                rx="2.5"
                fill={accent}
                animate={isScanning ? { scaleY: [1, 0.25, 1] } : { opacity: [0.85, 1, 0.85] }}
                transition={{ duration: isScanning ? 0.5 : 2.2, repeat: Infinity }}
              />
              <motion.rect
                x="69.5"
                y="33.5"
                width="5.5"
                height="6"
                rx="2.5"
                fill={accent}
                animate={isScanning ? { scaleY: [1, 0.25, 1] } : { opacity: [0.85, 1, 0.85] }}
                transition={{ duration: isScanning ? 0.5 : 2.2, repeat: Infinity }}
              />
            </>
          )}

          {/* Mouth Status Bar */}
          <rect x="57" y="47.5" width="14" height="2.4" rx="1.2" fill={accent} opacity="0.7" />

          {/* Lower Torso / Drive Chassis */}
          <rect
            x="46"
            y="56"
            width="36"
            height="20"
            rx="7"
            fill="url(#robotBodyGrad)"
            stroke="rgba(255,255,255,0.2)"
            strokeWidth="1.4"
          />
          <circle cx="64" cy="66" r="4.5" fill="#0B0E14" stroke={accent} strokeWidth="1.5" />
        </motion.g>
      </svg>
    </div>
  );
}
