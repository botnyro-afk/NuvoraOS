import { Headphones } from 'lucide-react';

interface HeadphonesIconProps {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}

export function HeadphonesIcon({ size = 24, className, style }: HeadphonesIconProps) {
  return <Headphones size={size} strokeWidth={2} className={className} style={style} />;
}
