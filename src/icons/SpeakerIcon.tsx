import { Volume2, VolumeX } from 'lucide-react';

interface SpeakerIconProps {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
  muted?: boolean;
}

export function SpeakerIcon({ size = 24, className, style, muted }: SpeakerIconProps) {
  return muted
    ? <VolumeX size={size} strokeWidth={2} className={className} style={style} />
    : <Volume2 size={size} strokeWidth={2} className={className} style={style} />;
}
