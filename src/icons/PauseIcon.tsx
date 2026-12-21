import { Pause } from 'lucide-react';

interface PauseIconProps {
  size?: number;
  className?: string;
}

export function PauseIcon({ size = 14, className }: PauseIconProps) {
  return <Pause size={size} fill="currentColor" strokeWidth={0} className={className} />;
}
