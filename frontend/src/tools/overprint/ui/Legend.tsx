/** What the colours and textures mean. */
import { KINDS, ramp, STEPS } from "./loud";
import s from "./Bed.module.css";

export function Legend() {
  const r = ramp("#2d5fc4");
  return (
    <div className={s.key} role="note" aria-label="What the colours mean">
      <h4>Colour is loudness</h4>
      <p>
        <span className={s.ramp} style={{ background: `linear-gradient(90deg, ${[1, 4, 8, 12, STEPS].map((i) => r[i]).join(",")})` }} />
        quiet → full
      </p>
      <p>
        <span className={s.hatch} />
        silent
      </p>
      <h4>Texture is the part</h4>
      <div className={s.textures}>
        {(
          [
            ["vocals", "Voice"],
            ["drums", "Drums"],
            ["bass", "Bass"],
            ["music", "Music"],
          ] as const
        ).map(([k, label]) => (
          <span key={k}>
            <i data-k={k} />
            {label}
          </span>
        ))}
      </div>
      <h4>A gold strip on a block: that song’s chorus</h4>
      <h4>Sections</h4>
      <div className={s.kinds}>
        {KINDS.map((k) => (
          <span key={k.id}>
            <i style={{ background: k.tint }} />
            {k.id === "chorus" ? "★ Chorus" : k.label}
          </span>
        ))}
      </div>
    </div>
  );
}
