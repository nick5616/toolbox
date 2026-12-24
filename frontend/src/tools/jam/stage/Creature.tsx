/**
 * The living body: the canvas, the hands on it, and the frame loop. What the
 * hands ask for is sent to the board as ordinary controls; what is drawn is
 * read back from the mixer's own meters, so picture and sound share a clock and
 * a replayed take moves the animal as it moved.
 */
import { frames, useSeen } from "@/desktop/window/frames";
import { useState, useEffect, useRef } from "react";
import { createBody, describeGenome, organWords, REST, type BodyPose, type BodyStem, type Genome } from "@/blocks/looks/body";
import { useWindowKey } from "@/lib/shortcuts";
import { jamBoard, useJam, type Channel } from "../store";
import { dresser } from "./covers";
import { BODY_INSERT, HAND_CONTROLS, type HandControl } from "./controls";
import { quantise, zoneAt, ZONE_HINT } from "./hands";
import { toast } from "@/components";
import { stage } from "./shared";
import { drawThreads, Trail } from "./trail";
import { kindOf } from "./useGenome";
import s from "./stage.module.css";

export const KEYS: Record<string, HandControl> = { s: "squeeze", t: "stretch", l: "lift", p: "apart", k: "shake" };

/** Every control back to rest, and the hands let go. */
export function panic(): void {
  stage.hands.reset();
  drops.cancel();
  jamBoard().panic();
}

/** A drop waiting for its downbeat. */
const drops = {
  at: null as number | null,
  deadline: 0,
  cancel() {
    this.at = null;
    stage.hands.hanging = 0;
  },
  /** Held up and let go: it lands on the next downbeat, with everything. */
  release(height: number) {
    const board = jamBoard();
    const engine = board.engine;
    const { playing, tempoBpm, pass } = useJam.getState();
    if (!engine) return;
    let at: number | null = null;
    if (playing) {
      const sec = engine.state().sec;
      const bar = 240 / (tempoBpm * (pass ? 1 : board.value("master", "tempo") || 1));
      at = Math.ceil(sec / bar + 0.06) * bar;
    }
    board.set("master", "body.lift", 0, { at });
    board.set("master", "body.land", 1, { at });
    stage.hands.hanging = Math.max(0.35, height);
    this.at = at ?? 0;
    this.deadline = performance.now() + (at === null ? 0 : (at - engine.state().sec) * 1000 + 400);
  },
  due(sec: number, playing: boolean): boolean {
    if (this.at === null) return false;
    if (playing && sec < this.at && performance.now() < this.deadline) return false;
    this.at = null;
    return true;
  },
};

export function drop(): void {
  void start();
  drops.release(0.8);
}

/** A hand on the body is enough to start it playing. */
function start(): Promise<void> {
  const { playing, pass, channels } = useJam.getState();
  return !playing && !pass && channels.length ? jamBoard().play() : Promise.resolve();
}

/** Whether a channel is heard, from the board (or the take being played over). */
function audible(c: Channel, channels: Channel[], values: Record<string, number>): boolean {
  const on = (key: string) => (values[key] ?? 0) >= 0.5;
  if (on(`${c.id}/mute`) || on(`${c.side}/mute`)) return false;
  const solo = channels.some((x) => on(`${x.id}/solo`)) || on("a/solo") || on("b/solo");
  return !solo || on(`${c.id}/solo`) || on(`${c.side}/solo`);
}

interface Alive {
  grow: number;
  hit: number;
  was: number;
  born: number;
}

/**
 * Muting from the body takes two goes: a click says which part that is and
 * offers to mute it; the offer is what mutes, and it can be taken back.
 */
export function mute(id: string, name: string): void {
  const board = jamBoard();
  const was = board.held(id, "mute");
  board.toggle(id, "mute");
  toast({ title: was >= 0.5 ? `${name} is back` : `${name} muted`, action: { label: "Undo", onClick: () => jamBoard().set(id, "mute", was) } });
}

export function Creature({ genome, still }: { genome: Genome | null; still: boolean }) {
  const [asked, setAsked] = useState<{ id: string; x: number; y: number } | null>(null);
  /** Read by the drawing loop: no hover words over an offer that is waiting. */
  const offering = useRef(false);
  const askedName = useJam((j) => j.channels.find((c) => c.id === asked?.id)?.name ?? "");
  const askedMuted = useJam((j) => !!asked && (j.pending[`${asked.id}/mute`] ?? j.values[`${asked.id}/mute`] ?? 0) >= 0.5);
  useEffect(() => {
    offering.current = !!asked;
    if (!asked) return;
    const t = window.setTimeout(() => setAsked(null), 4000);
    return () => window.clearTimeout(t);
  }, [asked]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const hint = useRef<HTMLDivElement>(null);
  const gene = useRef(genome);
  gene.current = genome;
  const calm = useRef(still);
  calm.current = still;
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const bodyRef = useRef<ReturnType<typeof createBody> | null>(null);

  const seen = useSeen();
  useEffect(() => {
    const el = canvas.current;
    const top = over.current;
    if (!el || !top) return;
    const saved = window.localStorage.getItem("jam.quality");
    const body = createBody(el, { quality: saved === null ? "auto" : Number(saved) });
    bodyRef.current = body;
    stage.mesh = () => body.mesh();
    const dress = dresser(body);
    let size = { w: 0, h: 0 };
    const observer = new ResizeObserver(([e]) => {
      size = { w: e!.contentRect.width, h: e!.contentRect.height };
      if (!size.w || !size.h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      body.resize(size.w, size.h, dpr);
      top.width = Math.round(size.w * dpr);
      top.height = Math.round(size.h * dpr);
    });
    observer.observe(el);

    const alive = new Map<string, Alive>();
    const sent: Record<string, number> = {};
    /** Pan and level before the hands pulled it apart. */
    let apartBase: Map<string, { pan: number; gain: number }> | null = null;
    const trail = new Trail();
    let time = 1.7;
    let beat = 0;
    let impact = 0;
    let landWas = 0;
    let last = performance.now();
    const born = performance.now();

    const send = (target: string, id: string, v: number) => {
      const key = `${target}/${id}`;
      if (sent[key] === v) return;
      sent[key] = v;
      jamBoard().set(target, id, v);
    };

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!size.w || !el.isConnected || !el.offsetParent) return;
      const state = useJam.getState();
      const board = jamBoard();
      const engine = board.engine;
      const playing = state.playing && !!engine;
      const clock = engine?.state();
      const hands = stage.hands;
      const where = body.where();
      const R = where?.r ?? Math.min(size.h, size.w) * 0.22;
      hands.step(dt, R);
      if (clock && drops.due(clock.sec, playing)) {
        hands.land();
        sent["master/body.lift"] = 0;
        impact = 1;
      }

      // ── hands → sound ──
      if (engine && state.channels.length) {
        for (const k of HAND_CONTROLS) {
          if (k === "lift" && drops.at !== null) continue;
          const v = quantise(hands.value[k]);
          // never send a rest nobody moved from
          if (v !== 0 || (sent[`master/body.${k}`] ?? 0) !== 0) send("master", `body.${k}`, v);
        }
        const apart = quantise(hands.value.apart);
        if (apart > 0 || apartBase) {
          apartBase ??= new Map(state.channels.map((c) => [c.id, { pan: board.value(c.id, "pan"), gain: board.value(c.id, "gain") }]));
          const voices = new Set(state.channels.filter((c) => c.role.includes("vocal")).map((c) => c.id));
          if (!voices.size) {
            const heart = gene.current?.organs.find((o) => o.system === "heart")?.stem;
            if (heart) voices.add(heart);
          }
          for (const c of state.channels) {
            const base = apartBase.get(c.id) ?? { pan: 0, gain: board.rest(c.id, "gain") };
            const side = voices.has(c.id) ? -1 : 1;
            send(c.id, "pan", quantise(base.pan + side * 0.9 * apart));
            const db = Math.round((side < 0 ? hands.voiceDb : hands.bandDb) * 2) / 2;
            if (db !== 0 || sent[`${c.id}/gain`] !== undefined) send(c.id, "gain", base.gain + db);
          }
          if (apart === 0) {
            for (const c of state.channels) {
              delete sent[`${c.id}/pan`];
              delete sent[`${c.id}/gain`];
            }
            apartBase = null;
          }
        }
      }

      // ── sound → picture ──
      const meter = (k: HandControl) => engine?.meters(`master/${BODY_INSERT[k].insert}`)?.[BODY_INSERT[k].meter] ?? 0;
      const amount = (k: HandControl) => Math.max(hands.value[k], playing ? meter(k) : 0);
      const land = playing ? (engine?.meters("master/body-lift")?.[2] ?? 0) : 0;
      if (land > landWas + 0.2) impact = 1;
      landWas = land;
      impact *= Math.exp(-dt * 2.2);
      if (impact < 0.01) impact = 0;
      const reduced = calm.current;
      if (!reduced) time += dt * (playing ? 1 : 0.35);
      beat = playing ? (clock?.beat ?? beat) : reduced ? beat : beat + dt * 0.45;

      const values = state.values;
      let echo = 0;
      const stems: BodyStem[] = state.channels.map((c, i) => {
        let a = alive.get(c.id);
        if (!a) alive.set(c.id, (a = { grow: 0, hit: 0, was: 0, born: Math.max(born, now) + i * 550 }));
        const heard = audible(c, state.channels, values);
        const want = heard && !c.missing && gene.current && now >= a.born ? 1 : 0;
        a.grow = want > a.grow ? Math.min(want, a.grow + dt * (reduced ? 4 : 0.9)) : Math.max(want, a.grow - dt * (reduced ? 6 : 2.4));
        const l = engine?.levels(c.id);
        const idle = 0.24 + 0.1 * Math.sin(time * 1.3 + i * 2);
        const level = playing ? Math.min(1, (l?.rms ?? 0) * 3.4) : idle;
        a.hit = Math.max(a.hit * Math.exp(-dt * 9), playing && level - a.was > 0.08 ? 1 : 0);
        a.was = level;
        const total = (l?.low ?? 0) + (l?.mid ?? 0) + (l?.high ?? 0) + 1e-6;
        let history: ArrayLike<number>;
        if (!playing || reduced || !engine) history = Array.from({ length: 64 }, (_, k) => (reduced ? level * 0.8 : 0.2 + 0.16 * Math.sin(k / 6 - time * 2 + i)));
        else {
          const h = engine.history(c.id, 3);
          history = Array.from({ length: 64 }, (_, k) => Math.min(1, (h[h.length - 1 - k * 3] ?? 0) * 2.4));
        }
        echo = Math.max(echo, values[`${c.id}/echo`] ?? 0);
        return { id: c.id, kind: kindOf(c.role), level, hit: playing ? a.hit : 0, bright: ((l?.high ?? 0) * 2 + (l?.mid ?? 0)) / total, pitch: -1, history, grow: a.grow, muted: !heard };
      });

      const g = gene.current;
      const pose: BodyPose = {
        ...REST,
        x: hands.x,
        // lifting already raises it; adding the whole drag would carry it off the stage
        y: Math.max(0, hands.y),
        squeeze: amount("squeeze"),
        stretch: reduced ? amount("stretch") * 0.5 : amount("stretch"),
        axis: hands.axis,
        lift: amount("lift"),
        impact,
        split: amount("apart"),
        shake: reduced ? 0 : amount("shake"),
      };
      // Voice pitch from its organ's own sound body.
      const voice = g?.organs.find((o) => o.system === "heart");
      const vs = voice && stems.find((x) => x.id === voice.stem);
      if (vs) vs.pitch = voice.dna.pitch;
      body.render({ stems: g ? stems : [], pose, time, beat, seed: g?.seed ?? 1, genome: g ?? undefined, focus: stage.focus || undefined }, { trail: reduced ? 0 : Math.max(pose.stretch, echo * 0.8), skin: dress(dt) });

      // ── what lies over the picture: threads to the vessels, and time passing ──
      const o = top.getContext("2d");
      const mesh = body.mesh();
      if (o && mesh) {
        const dpr = top.width / size.w;
        o.setTransform(dpr, 0, 0, dpr, 0, 0);
        o.clearRect(0, 0, size.w, size.h);
        const box = top.getBoundingClientRect();
        drawThreads(o, box, mesh, stems, stage.pods, stage.colors, stage.focus, time);
        trail.frame(o, size.w, size.h, engine, state.session?.name ?? "", playing, mesh.light.color);
        const p = pointer.current;
        const tip = hint.current;
        if (tip) {
          const zone = p && !hands.holding ? zoneAt(mesh, p.x, p.y) : "water";
          const stem = p && zone !== "water" ? body.hit(p.x, p.y) : null;
          const channel = stem ? state.channels.find((c) => c.id === stem) : null;
          el.style.cursor = hands.holding ? "grabbing" : zone === "water" ? "default" : "grab";
          if (p && zone !== "water" && g && !offering.current) {
            tip.hidden = false;
            tip.style.transform = `translate(${Math.min(size.w - 190, p.x + 16)}px, ${Math.max(6, p.y - 44)}px)`;
            const name = channel ? `${channel.name}: ${organWords(g, channel.id)}. ` : "";
            const text = `${name}${ZONE_HINT[zone]}`;
            if (tip.textContent !== text) tip.textContent = text;
          } else tip.hidden = true;
        }
      }
    };
    let touched = 0;
    const touch = () => void (touched = performance.now());
    window.addEventListener("pointermove", touch, { passive: true });
    const stop = frames(draw, seen, () => !useJam.getState().playing && !stage.hands.holding && performance.now() - touched > 1500);
    const release = () => {
      stage.hands.reset();
      drops.cancel();
    };
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("blur", release);
      stop();
      window.removeEventListener("pointermove", touch);
      observer.disconnect();
      release();
      stage.focus = "";
      body.dispose();
      bodyRef.current = null;
      stage.mesh = null;
    };
  }, []);

  const at = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const up = (e: React.PointerEvent, cancelled: boolean) => {
    const out = stage.hands.up(e.pointerId, cancelled);
    if (out.tap) {
      const id = bodyRef.current?.hit(out.tap.x, out.tap.y);
      const zone = bodyRef.current?.mesh() ? zoneAt(bodyRef.current.mesh()!, out.tap.x, out.tap.y) : "water";
      setAsked(id && zone !== "water" ? { id, x: out.tap.x, y: out.tap.y } : null);
    } else if (out.drop) drops.release(out.drop);
  };

  // Keys are listened for while the body has the focus; letting go may happen anywhere.
  useWindowKey("keyup", (e) => {
    const control = KEYS[e.key.toLowerCase()];
    if (!control) return;
    const height = stage.hands.key(control, false);
    if (height) drops.release(height);
  });

  const label = genome ? `The sound as a living thing. ${describeGenome(genome)}.` : "The sound as a living thing, not grown yet.";

  return (
    <>
      <canvas
        ref={canvas}
        className={s.creature}
        tabIndex={0}
        role="application"
        data-tip-off=""
        aria-label={`${label} Drag it to lift, squeeze, stretch or pull apart; click a part to be offered its mute. Keys: hold S to squeeze, T to stretch, L to lift, P to pull apart, K to shake, D to drop, numbers to mute. Shift holds them down.`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const mesh = bodyRef.current?.mesh();
          const p = at(e);
          e.currentTarget.focus({ preventScroll: true });
          setAsked(null);
          if (!mesh) return;
          const zone = zoneAt(mesh, p.x, p.y);
          if (zone === "water" && !e.shiftKey) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          void start();
          stage.hands.down(e.pointerId, p.x, p.y, zone, { shift: e.shiftKey, alt: e.altKey });
        }}
        onPointerMove={(e) => {
          const p = at(e);
          pointer.current = p;
          stage.hands.move(e.pointerId, p.x, p.y);
        }}
        onPointerUp={(e) => up(e, false)}
        onPointerCancel={(e) => up(e, true)}
        onPointerLeave={() => (pointer.current = null)}
        onWheel={(e) => {
          const mesh = bodyRef.current?.mesh();
          const p = { x: e.clientX - e.currentTarget.getBoundingClientRect().left, y: e.clientY - e.currentTarget.getBoundingClientRect().top };
          if (!mesh || zoneAt(mesh, p.x, p.y) === "water") return;
          void start();
          stage.hands.wheel(e.deltaY);
        }}
        onKeyDown={(e) => {
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          const key = e.key.toLowerCase();
          const control = KEYS[key];
          const n = Number(e.key);
          if (control) {
            e.preventDefault();
            if (e.repeat) return;
            void start();
            stage.hands.key(control, true, e.shiftKey);
          } else if (key === "d" && !e.repeat) {
            e.preventDefault();
            drop();
          } else if (n >= 1 && n <= 8) {
            const c = useJam.getState().channels[n - 1];
            if (c) {
              e.preventDefault();
              jamBoard().toggle(c.id, "mute");
            }
          }
        }}
      />
      <canvas ref={over} className={s.over} aria-hidden="true" />
      <div ref={hint} className={s.hint} hidden aria-hidden="true" />
      {asked && askedName && (
        <button
          type="button"
          className={s.muteAsk}
          style={{ left: asked.x, top: asked.y }}
          onClick={() => {
            mute(asked.id, askedName);
            setAsked(null);
          }}
        >
          {askedMuted ? "Bring back" : "Mute"} {askedName}
        </button>
      )}
    </>
  );
}
