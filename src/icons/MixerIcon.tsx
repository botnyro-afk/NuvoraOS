import { SlidersHorizontal } from "lucide-react";

interface MixerIconProps {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}

export function MixerIcon({ size = 16, className, style }: MixerIconProps) {
  return <SlidersHorizontal size={size} strokeWidth={2} className={className} style={style} />;
}
