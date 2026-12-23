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
    <circle cx="40" cy="34" r="29" fill="#070807" stroke="#3b352d" strokeWidth="4" />
    <circle cx="40" cy="34" r="29" fill="none" stroke="#0c0b09" strokeWidth="4" strokeDasharray="1.5 7" />
    <g fill="none" strokeLinecap="round" stroke="#6f5a4d">
      <path d="M30 34C18 32 10 24 17 14c4-4 9-1 6 3" strokeWidth="3.6" />
      <path d="M48 36c13-3 20-13 14-22-4-4-9 0-5 3" strokeWidth="3.6" />
      <path d="M32 46c-6 10-15 13-19 6-1-4 3-6 5-3" strokeWidth="3" />
      <path d="M46 46c5 11 15 12 18 5 1-4-3-6-5-2" strokeWidth="3" />
    </g>
    <g className={s.blob}>
      <path d="M22 40c-2-14 10-22 20-19s17 9 14 21-13 17-23 13-10-7-11-15Z" fill="#4a3b33" />
      <ellipse cx="38" cy="38" rx="14" ry="12" fill="#5c1b1c" />
      <ellipse cx="38" cy="38" rx="11.5" ry="9.6" fill="#120203" />
      <path d="M50.4 36.6L45.2 38.3L50.4 39.4ZM50.2 40.3L42.8 39.7L49.1 42.8ZM48.5 43.6L41.8 41.0L46.5 45.7ZM45.6 46.3L41.3 43.4L42.8 47.7ZM41.7 48.0L38.7 42.4L38.6 48.5ZM37.4 48.5L36.8 42.3L34.3 48.0ZM33.2 47.7L34.1 43.1L30.4 46.3ZM29.5 45.7L33.8 40.7L27.5 43.6ZM26.9 42.8L33.0 39.3L25.8 40.3ZM25.6 39.4L30.8 37.7L25.6 36.6ZM25.8 35.7L33.2 36.3L26.9 33.2ZM27.5 32.4L34.2 35.0L29.5 30.3ZM30.4 29.7L34.7 32.6L33.2 28.3ZM34.3 28.0L37.3 33.6L37.4 27.5ZM38.6 27.5L39.2 33.7L41.7 28.0ZM42.8 28.3L41.9 32.9L45.6 29.7ZM46.5 30.3L42.2 35.3L48.5 32.4ZM49.1 33.2L43.0 36.7L50.2 35.7Z" fill="#d8ccab" />
    </g>
    <g className={s.eyes}>
      <ellipse cx="47" cy="24.5" rx="5.4" ry="3.9" fill="#1c100a" />
      <circle cx="47" cy="25" r="3.1" fill="#c98a22" />
      <ellipse cx="47" cy="25" rx=".8" ry="2.7" fill="#060302" />
      <circle cx="45.9" cy="23.8" r=".8" fill="#fff" />
      <path d="M41 24q6-6 12 0" fill="none" stroke="#2a1d18" strokeWidth="2.2" />
      <ellipse cx="27" cy="31" rx="3" ry="2" fill="#a86f1c" />
      <ellipse cx="27" cy="31" rx=".6" ry="1.7" fill="#060302" />
    </g>
  </Svg>
);

const farSide = () => (
  <Svg>
    <circle cx="40" cy="34" r="30" fill="#2b323c" />
    <circle cx="40" cy="34" r="30" fill="none" stroke="#56606e" strokeWidth="2" strokeDasharray="5 6.4" />
    <circle cx="40" cy="34" r="22" fill="#1a2029" stroke="#44505f" strokeWidth="1.4" />
    <circle cx="40" cy="34" r="19" fill="none" stroke="#3a4553" strokeWidth="3" strokeDasharray="3 5" />
    <circle cx="40" cy="34" r="13" fill="#05070b" stroke="#2c3746" />
    <g className={s.eyes}>
      <path d="M30 34q10-8 20 0-10 8-20 0Z" fill="#8c9488" />
      <circle cx="40" cy="34" r="4.6" fill="#d9d6ad" />
      <ellipse cx="40" cy="34" rx="1.3" ry="4" fill="#030304" />
    </g>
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
