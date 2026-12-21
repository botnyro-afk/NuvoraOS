import { Volume2 } from 'lucide-react';

interface VolumeHighIconProps {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}

export function VolumeHighIcon({ size = 12, className, style }: VolumeHighIconProps) {
  return <Volume2 size={size} strokeWidth={2} className={className} style={style} />;
}
