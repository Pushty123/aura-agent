import { modeColor } from '../aura/colors';
import type { ModeId } from '../types';

export function ModePreviewCard({
  title,
  rows,
  modeId,
  ariaLabel = 'Mode preview',
}: {
  title: string;
  rows: string[];
  modeId?: ModeId;
  ariaLabel?: string;
}) {
  return (
    <article className="voice-preview-card" aria-label={ariaLabel}>
      <h3 className="voice-preview-title">
        <span style={modeId ? { color: modeColor(modeId) } : undefined}>{title}</span>
      </h3>
      <ul>
        {rows.map((row) => <li key={row}>{row}</li>)}
      </ul>
    </article>
  );
}
