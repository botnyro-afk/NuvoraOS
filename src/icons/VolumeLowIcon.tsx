import { Volume1 } from 'lucide-react';

interface VolumeLowIconProps {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}

export function VolumeLowIcon({ size = 12, className, style }: VolumeLowIconProps) {
  return <Volume1 size={size} strokeWidth={2} className={className} style={style} />;
}
