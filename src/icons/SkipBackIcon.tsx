import { Rewind } from 'lucide-react';

interface SkipBackIconProps {
  size?: number;
  className?: string;
}

export function SkipBackIcon({ size = 28, className }: SkipBackIconProps) {
  return <Rewind size={Math.round(size * 0.72)} fill="currentColor" strokeWidth={0} className={className} />;
}
