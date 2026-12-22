/**
 * The things in the niches, drawn here. Awake ones move (`data-alive` on the
 * shelf turns the animations on); asleep ones hold still in the dark.
 */
import type { ReactNode } from "react";
import s from "./objects.module.css";

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg className={s.thing} viewBox="0 0 80 64" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

const geode = () => (
  <Svg>
    <path d="M10 46C6 30 18 12 38 11s36 12 36 30c0 11-12 16-32 16S13 57 10 46Z" fill="#4a3a35" />
    <path d="M17 44c-3-13 8-24 23-24s27 9 26 22c-1 8-11 11-25 11S19 52 17 44Z" fill="#1b0f24" />
    <g className={s.facets} stroke="#fff" strokeOpacity=".35" strokeWidth=".5">
      <path d="M24 46l4-16 6 4 1 15Z" fill="#8a5cff" />
      <path d="M34 50l1-27 7-8 5 11-4 25Z" fill="#46d6e8" />
      <path d="M45 50l6-22 7 3-3 19Z" fill="#ff6fb0" />
      <path d="M55 48l4-12 5 3-2 8Z" fill="#ffd36a" />
    </g>
    <path className={s.spark} d="M42 12l1.2 4 4 1.2-4 1.2L42 22l-1.2-3.6-4-1.2 4-1.2Z" fill="#fff" />
  </Svg>
);

const hole = () => (
  <Svg>
    <ellipse className={s.disc} cx="40" cy="34" rx="33" ry="9" fill="none" stroke="#ffa45c" strokeWidth="2.6" strokeDasharray="30 6 12 5" />
    <circle cx="40" cy="31" r="17" fill="#000" />
    <circle className={s.ring} cx="40" cy="31" r="18.5" fill="none" stroke="#ffdcae" strokeWidth="1.6" />
    <path d="M8 34c6 8 54 14 64 0" fill="none" stroke="#ff7a4a" strokeWidth="2.2" opacity=".9" />
    <path className={s.infall} d="M2 12C24 12 26 30 24 34" fill="none" stroke="#7fc7ff" strokeWidth="1.2" strokeDasharray="5 7" />
  </Svg>
);

const weather = () => (
  <Svg>
    <path d="M25 10h30v5c7 4 9 9 9 17v18c0 6-4 9-9 9H25c-5 0-9-3-9-9V32c0-8 2-13 9-17Z" fill="#9fd0e0" fillOpacity=".16" stroke="#cfeaf2" strokeOpacity=".6" />
    <rect x="25" y="5" width="30" height="7" rx="2" fill="#a9824a" />
    <path className={s.cloud} d="M27 34c-1-6 7-8 10-4 2-6 13-5 13 2 6-1 7 7 1 8H30c-4 0-5-4-3-6Z" fill="#dfe8f2" />
    <path className={s.rain} d="M32 44l-3 8M42 44l-3 8M52 44l-3 8" stroke="#7fb8ff" strokeWidth="1.6" strokeDasharray="3 4" />
  </Svg>
);

const misprint = () => (
  <Svg>
    <g className={s.plate1} style={{ mixBlendMode: "screen" }}>
      <rect x="17" y="11" width="40" height="42" rx="2" fill="#ff3d7f" fillOpacity=".75" />
    </g>
    <g className={s.plate2} style={{ mixBlendMode: "screen" }}>
      <rect x="23" y="13" width="40" height="42" rx="2" fill="#19d3e6" fillOpacity=".75" />
    </g>
    <circle cx="40" cy="32" r="11" fill="#ffe45c" />
  </Svg>
);

const laser = () => (
  <Svg>
    <rect x="8" y="22" width="30" height="24" rx="3" fill="#2c3038" stroke="#8c93a3" />
    <circle cx="38" cy="34" r="5" fill="#111" stroke="#c99b52" />
    <path className={s.beam} d="M42 34L74 12M42 34l33 4M42 34l26 22" stroke="#4dff9a" strokeWidth="1.5" />
    <circle cx="16" cy="30" r="2" fill="#ff5a4a" />
  </Svg>
);

const thing = () => (
  <Svg>
    <path className={s.blob} d="M20 54C10 40 20 14 41 14s31 24 21 40c-6 9-36 9-42 0Z" fill="#8fbf6a" />
    <g className={s.eyes}>
      <circle cx="32" cy="32" r="5" fill="#fff" />
      <circle cx="49" cy="32" r="5" fill="#fff" />
      <circle cx="33" cy="33" r="2.2" fill="#14210c" />
      <circle cx="50" cy="33" r="2.2" fill="#14210c" />
    </g>
    <path d="M34 45q7 5 14 0" fill="none" stroke="#14210c" strokeWidth="1.8" strokeLinecap="round" />
  </Svg>
);

const farSide = () => (
  <Svg>
    <path className={s.band} d="M12 34c0-20 24-20 30-4s26 18 26 0-20-18-28-2-28 24-28 6Z" fill="none" stroke="#d9c7ff" strokeWidth="7" strokeLinecap="round" />
    <path d="M12 34c0-20 24-20 30-4s26 18 26 0-20-18-28-2-28 24-28 6Z" fill="none" stroke="#6b4bb8" strokeWidth="1.4" />
  </Svg>
);

const jar = () => (
  <Svg>
    <path d="M26 14h28v5c6 4 8 8 8 15v18c0 5-4 7-8 7H26c-4 0-8-2-8-7V34c0-7 2-11 8-15Z" fill="#fff" fillOpacity=".08" stroke="#fff" strokeOpacity=".5" />
    <circle className={s.spark} cx="40" cy="39" r="6" fill="#f2d695" />
  </Svg>
);

const ART: Record<string, () => ReactNode> = { geode, "black-hole": hole, weather, misprint, "laser-box": laser, thing, "no-far-side": farSide };

export function EffectObject({ id }: { id: string }) {
  return <>{(ART[id] ?? jar)()}</>;
}
