export function AuraBackground() {
  return (
    <div className="aura-background" aria-hidden="true">
      <span className="aura-background__glow aura-background__glow--top" />
      <span className="aura-background__glow aura-background__glow--right" />
      <span className="aura-background__glow aura-background__glow--bottom" />
      <span className="aura-background__grain" />
      <span className="aura-background__vignette" />
    </div>
  );
}
