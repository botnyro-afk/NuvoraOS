import { FastForward } from 'lucide-react';

interface SkipForwardIconProps {
  size?: number;
  className?: string;
}

export function SkipForwardIcon({ size = 28, className }: SkipForwardIconProps) {
  return <FastForward size={Math.round(size * 0.72)} fill="currentColor" strokeWidth={0} className={className} />;
}
