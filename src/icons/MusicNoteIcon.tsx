import { Music } from 'lucide-react';

interface MusicNoteIconProps {
  size?: number;
  className?: string;
}

export function MusicNoteIcon({ size = 32, className }: MusicNoteIconProps) {
  return <Music size={size} strokeWidth={2} className={className} />;
}
