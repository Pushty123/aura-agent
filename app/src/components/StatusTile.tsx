import type { LucideIcon } from 'lucide-react';

interface StatusTileProps {
  label: string;
  detail: string;
  icon: LucideIcon;
  onClick: () => void;
  wide?: boolean;
}

export function StatusTile({ label, detail, icon: Icon, onClick, wide = false }: StatusTileProps) {
  return (
    <button
      type="button"
      className={`aura-home-tile${wide ? ' aura-home-tile-wide' : ''}`}
      aria-label={`${label}. ${detail}. Open ${label} screen.`}
      onClick={onClick}
    >
      <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
      <span className="aura-home-tile-copy">
        <strong>{label}</strong>
        <span>{detail}</span>
      </span>
    </button>
  );
}
