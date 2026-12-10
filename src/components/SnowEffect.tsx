import { useEffect, useRef, useState, useCallback, memo } from "react";

export interface SnowSettings {
  enabled: boolean;
  intensity: number; // 10-100 (kar tanesi sayısı)
  speed: number; // 10-100 (düşüş hızı)
  windDirection: number; // -100 to 100 (- sol, + sağ)
  windStrength: number; // 0-100 (rüzgar şiddeti)
  snowflakeSize: number; // 20-100 (boyut)
  opacity: number; // 0.2-1.0
}

export const DEFAULT_SNOW_SETTINGS: SnowSettings = {
  enabled: false,
  intensity: 50,
  speed: 50,
  windDirection: 20,
  windStrength: 30,
  snowflakeSize: 50,
  opacity: 0.8,
};

interface Snowflake {
  id: number;
  x: number;
  y: number;
  size: number;
  opacity: number;
  speed: number;
  wobble: number;
  wobbleSpeed: number;
}

export const SnowEffect = memo(function SnowEffect({ settings }: { settings: SnowSettings }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const snowflakesRef = useRef<Snowflake[]>([]);
  const animationFrameRef = useRef<number>(0);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });

  // Ekran boyutlarını al
  useEffect(() => {
    const updateDimensions = () => {
      setDimensions({
        width: window.innerWidth,
        height: window.innerHeight,
      });
    };
    updateDimensions();
    window.addEventListener("resize", updateDimensions);
    return () => window.removeEventListener("resize", updateDimensions);
  }, []);

  // Kar tanesi oluştur
  const createSnowflake = useCallback(
    (id: number, startFromTop = true): Snowflake => {
      const baseSize = 2 + (settings.snowflakeSize / 100) * 6;
      const sizeVariation = baseSize * (0.5 + Math.random() * 1);
      
      return {
        id,
        x: Math.random() * dimensions.width,
        y: startFromTop ? -20 : Math.random() * dimensions.height,
        size: sizeVariation,
        opacity: 0.4 + Math.random() * 0.6 * settings.opacity,
        speed: 0.5 + (settings.speed / 100) * 3 + Math.random() * 1.5,
        wobble: Math.random() * Math.PI * 2,
        wobbleSpeed: 0.02 + Math.random() * 0.03,
      };
    },
    [dimensions.width, dimensions.height, settings.snowflakeSize, settings.speed, settings.opacity]
  );

  // Kar tanelerini başlat
  useEffect(() => {
    if (!settings.enabled || dimensions.width === 0) return;

    const count = Math.floor((settings.intensity / 100) * 150) + 10;
    snowflakesRef.current = Array.from({ length: count }, (_, i) =>
      createSnowflake(i, false)
    );
  }, [settings.enabled, settings.intensity, dimensions, createSnowflake]);

  // Animasyon döngüsü
  useEffect(() => {
    if (!settings.enabled || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const windX = (settings.windDirection / 100) * (settings.windStrength / 100) * 3;

    const animate = () => {
      ctx.clearRect(0, 0, dimensions.width, dimensions.height);

      snowflakesRef.current.forEach((flake, index) => {
        // Pozisyon güncelle
        flake.wobble += flake.wobbleSpeed;
        const wobbleX = Math.sin(flake.wobble) * 1.5;
        
        flake.x += windX + wobbleX;
        flake.y += flake.speed;

        // Ekrandan çıktıysa yeniden başlat
        if (flake.y > dimensions.height + 20) {
          snowflakesRef.current[index] = createSnowflake(flake.id, true);
          return;
        }
        if (flake.x < -20) {
          flake.x = dimensions.width + 20;
        } else if (flake.x > dimensions.width + 20) {
          flake.x = -20;
        }

        // Kar tanesini çiz
        ctx.beginPath();
        ctx.arc(flake.x, flake.y, flake.size, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${flake.opacity})`;
        ctx.fill();

        // Parlama efekti
        const gradient = ctx.createRadialGradient(
          flake.x, flake.y, 0,
          flake.x, flake.y, flake.size * 2
        );
        gradient.addColorStop(0, `rgba(255, 255, 255, ${flake.opacity * 0.3})`);
        gradient.addColorStop(1, "rgba(255, 255, 255, 0)");
        ctx.beginPath();
        ctx.arc(flake.x, flake.y, flake.size * 2, 0, Math.PI * 2);
        ctx.fillStyle = gradient;
        ctx.fill();
      });

      animationFrameRef.current = requestAnimationFrame(animate);
    };

    animate();

    return () => {
      cancelAnimationFrame(animationFrameRef.current);
    };
  }, [settings, dimensions, createSnowflake]);

  if (!settings.enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      width={dimensions.width}
      height={dimensions.height}
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        pointerEvents: "none",
        zIndex: 9999,
      }}
    />
  );
});

// Noel Baba SVG İkonu
export function SantaIcon({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* Şapka */}
      <path
        d="M6 10C6 10 7 4 12 4C17 4 18 10 18 10"
        stroke="#C41E3A"
        strokeWidth="2"
        strokeLinecap="round"
        fill="#C41E3A"
      />
      {/* Şapka pomponu */}
      <circle cx="18" cy="5" r="2" fill="white" />
      {/* Şapka kenarı (beyaz kürk) */}
      <rect x="5" y="9" width="14" height="3" rx="1.5" fill="white" />
      {/* Yüz */}
      <circle cx="12" cy="15" r="4" fill="#FFE4C4" />
      {/* Gözler */}
      <circle cx="10.5" cy="14" r="0.75" fill="#2D2D2D" />
      <circle cx="13.5" cy="14" r="0.75" fill="#2D2D2D" />
      {/* Burun */}
      <circle cx="12" cy="15.5" r="0.75" fill="#E8A090" />
      {/* Sakal */}
      <path
        d="M8 17C8 17 9 20 12 20C15 20 16 17 16 17"
        stroke="white"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M7 16C7 19 9 21 12 21C15 21 17 19 17 16"
        fill="white"
      />
    </svg>
  );
}

// Kar tanesi SVG İkonu
export function SnowflakeIcon({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="12" y1="2" x2="12" y2="22" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
      <line x1="19.07" y1="4.93" x2="4.93" y2="19.07" />
      {/* Dallar */}
      <line x1="12" y1="2" x2="9" y2="5" />
      <line x1="12" y1="2" x2="15" y2="5" />
      <line x1="12" y1="22" x2="9" y2="19" />
      <line x1="12" y1="22" x2="15" y2="19" />
      <line x1="2" y1="12" x2="5" y2="9" />
      <line x1="2" y1="12" x2="5" y2="15" />
      <line x1="22" y1="12" x2="19" y2="9" />
      <line x1="22" y1="12" x2="19" y2="15" />
    </svg>
  );
}

// Rüzgar yönü SVG İkonu
export function WindIcon({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M17.7 7.7a2.5 2.5 0 1 1 1.8 4.3H2" />
      <path d="M9.6 4.6A2 2 0 1 1 11 8H2" />
      <path d="M12.6 19.4A2 2 0 1 0 14 16H2" />
    </svg>
  );
}

// Hız SVG İkonu
export function SpeedIcon({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 2v4" />
      <path d="M12 18v4" />
      <path d="m4.93 4.93 2.83 2.83" />
      <path d="m16.24 16.24 2.83 2.83" />
      <path d="M2 12h4" />
      <path d="M18 12h4" />
      <path d="m4.93 19.07 2.83-2.83" />
      <path d="m16.24 7.76 2.83-2.83" />
      <circle cx="12" cy="12" r="4" />
      <path d="M12 12 14 8" />
    </svg>
  );
}

// Yoğunluk SVG İkonu
export function IntensityIcon({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="8" cy="8" r="1.5" fill="currentColor" />
      <circle cx="16" cy="8" r="1.5" fill="currentColor" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
      <circle cx="8" cy="16" r="1.5" fill="currentColor" />
      <circle cx="16" cy="16" r="1.5" fill="currentColor" />
      <circle cx="12" cy="6" r="1" fill="currentColor" />
      <circle cx="12" cy="18" r="1" fill="currentColor" />
      <circle cx="6" cy="12" r="1" fill="currentColor" />
      <circle cx="18" cy="12" r="1" fill="currentColor" />
    </svg>
  );
}

// Boyut SVG İkonu
export function SizeIcon({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="8" cy="16" r="2" />
      <circle cx="12" cy="10" r="3" />
      <circle cx="17" cy="15" r="4" />
    </svg>
  );
}

// Opaklık SVG İkonu  
export function OpacityIcon({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
      <path d="M12 2.69v18.62" strokeDasharray="3 3" />
    </svg>
  );
}
