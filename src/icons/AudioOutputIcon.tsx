import { Headphones } from 'lucide-react';

interface AudioOutputIconProps {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}

export function AudioOutputIcon({ size = 24, className, style }: AudioOutputIconProps) {
  return <Headphones size={size} strokeWidth={2} className={className} style={style} />;
}
