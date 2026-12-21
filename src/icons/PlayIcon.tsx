import { Play } from 'lucide-react';

interface PlayIconProps {
  size?: number;
  className?: string;
}

export function PlayIcon({ size = 14, className }: PlayIconProps) {
  return <Play size={size} fill="currentColor" strokeWidth={0} className={className} style={{ marginLeft: '1px' }} />;
}
