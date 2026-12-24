/** The slip of paper for the chosen part: what you can do to it, and to this stretch of it. */
import { ShowInFolder } from "@/blocks/show-in-folder";
import { EFFECTS } from "@/blocks/cabinet/registry";
import { toNorm } from "@/blocks/cabinet/params";
import { IconButton } from "@/components";
import {
  activePath,
  addEffect,
  copyBlock,
  editBlock,
  editPart,
  friends,
  gathering,
  locked,
  NO_STAGE,
  OFF_STAGES,
  removeBlock,
  removeEffect,
  removePart,
  resting,
  setLeaveAs,
  setResting,
  setStage,
  splitBlock,
  STAGE_WORDS,
  toggleLock,
  type Role,
  type Stage,
} from "../model";
import { knock } from "../preview";
import type { Session } from "../session";
import { useHorizon } from "../store";
import { device } from "@/blocks/dsp/registry";
import { chainOf } from "../chains";
import { toggleRack } from "./ChainRack";
import { linger } from "../ghosts/ghosts";
import s from "./horizon.module.css";

const ROLES: Array<[string, string]> = [
  ["drums", "Drums"],
  ["bass", "Bass"],
  ["music", "Music"],
  ["lead", "Lead"],
  ["lead-vocal", "Lead vocal"],
  ["backing-vocal", "Backing vocal"],
  ["instrumental", "Instrumental"],
  ["full-mix", "Full mix"],
  ["texture", "Texture"],
  ["fx", "Effect"],
  ["one-shot", "One-shot"],
];

export function StageArt({ stage }: { stage: string }) {
  const ink = "var(--hz-ink)";
  return (
    <svg viewBox="0 0 56 34" aria-hidden="true">
      {stage === "gone-to-seed" && (
        <g>
          {[[8, 22, 2.4], [15, 10, 1.6], [24, 17, 3], [31, 6, 1.4], [38, 20, 2], [47, 11, 2.6], [50, 27, 1.2], [19, 28, 1.5]].map(([x, y, r], i) => (
            <circle key={i} cx={x} cy={y} r={r} fill={i % 3 ? "var(--hz-orpiment)" : "var(--hz-cinnabar)"} />
          ))}
          <path d="M6 30 Q28 26 50 8" stroke={ink} strokeWidth="0.6" fill="none" strokeDasharray="1 3" />
        </g>
      )}
      {stage === "pressed" && (
        <g fill="var(--hz-azurite)" opacity="0.7">
          <ellipse cx="28" cy="18" rx="22" ry="3.4" />
          <ellipse cx="18" cy="15" rx="8" ry="2" />
          <ellipse cx="39" cy="21" rx="9" ry="2" />
          <path d="M6 18H50" stroke={ink} strokeWidth="0.7" />
        </g>
      )}
      {stage === "roots" && (
        <g stroke="var(--hz-malachite)" fill="none" strokeWidth="1.6" strokeLinecap="round">
          <path d="M4 9H52" stroke={ink} strokeWidth="0.8" />
          <path d="M28 9V30M28 14q-10 3-14 15M28 18q9 2 13 12M28 23q-5 2-6 9M28 12q14 1 18 9" />
        </g>
      )}
    </svg>
  );
}

export function Slip({ session }: { session: Session }) {
  const doc = useHorizon((x) => x.doc);
  const sel = useHorizon((x) => x.sel);
  const solo = useHorizon((x) => x.solo);
  const racked = useHorizon((x) => x.chainFor === x.sel?.part);
  const pen = useHorizon((x) => x.bloomPen);
  const bar = useHorizon((x) => Math.floor(x.bar));
  const part = sel ? doc.parts.find((p) => p.id === sel.part) : undefined;
  if (!part) return null;
  const st = useHorizon.getState;
  const blocks = activePath(doc).blocks;
  const block = blocks.find((b) => b.id === sel?.block) ?? blocks.find((b) => b.source === part.id);
  const rest = resting(doc, part.id);
  const lock = locked(doc, part.id);
  const stretchLock = block ? locked(doc, block.id) : false;
  const gather = gathering(doc);
  const level = block?.gainDb ?? part.gainDb;
  const others = doc.parts.filter((p) => p.id !== part.id);

  const lay = (id: string) => {
    const def = EFFECTS.find((e) => e.id === id);
    if (!def || !block) return;
    const preset = def.presets[0];
    const params = Object.fromEntries(def.dsp.params.map((p) => [p.id, toNorm(p, preset?.params[p.id] ?? p.def)]));
    // over what you're looking at: eight bars from the walker, or the start
    const at = bar >= block.bar && bar < block.bar + block.bars - 1 ? Math.floor(bar - block.bar) : 0;
    const out = addEffect(st().doc, block.id, id, at, gather ? 0 : Math.min(8, block.bars - at), params, preset?.id ?? "");
    st().edit(() => out.doc);
    st().set({ sel: { part: part.id, block: block.id }, bloomPen: false });
    session.walk(block.bar + at);
    knock(0.7);
  };

  return (
    <aside className={s.slip} aria-label={part.name} data-scrolls="">
      <div className={`${s.row} ${s.between}`}>
        <h2 title={part.path}>{part.name}</h2>
        <IconButton size="sm" icon="x" label="Put the slip away" onClick={() => st().select(null)} />
      </div>

      <div className={s.row}>
        <select
          className={s.pick}
          aria-label="Role"
          value={part.role}
          onChange={(e) => st().edit((d) => editPart(d, part.id, { role: e.target.value as Role }))}
        >
          {ROLES.map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
        <span className={s.line}>
          {part.bars > 0 ? (
            <>
              <input
                key={`${part.id}:${part.bars}`}
                className={s.bars}
                aria-label="How many bars long this sound is"
                data-tip="If it was heard wrong, say how long it is"
                inputMode="decimal"
                defaultValue={Math.round(part.bars * 100) / 100}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (v >= 0.25 && v <= 512 && Math.abs(v - part.bars) > 0.005) st().edit((d) => editPart(d, part.id, { bars: v }));
                  else e.target.value = String(Math.round(part.bars * 100) / 100);
                }}
              />{" "}
              bars
            </>
          ) : (
            "one-shot"
          )}
          {part.grid.bpm > 0 ? ` · ${Math.round(part.grid.bpm)}` : ""}
          {part.key ? ` · ${part.key}` : ""}
        </span>
      </div>

      <div className={s.row}>
        <input
          className={s.fader}
          type="range"
          min={-30}
          max={6}
          step={0.5}
          value={level}
          aria-label="Level"
          onPointerDown={() => st().begin()}
          onPointerUp={() => st().end()}
          onBlur={() => st().end()}
          onChange={(e) => {
            const db = Number(e.target.value);
            st().edit((d) => (block && !gather ? editBlock(d, block.id, (b) => ({ ...b, gainDb: db })) : editPart(d, part.id, { gainDb: db })));
          }}
        />
        <span>{level > 0 ? `+${level}` : level} dB</span>
      </div>

      <div className={s.row}>
        <button type="button" className={s.tab} aria-pressed={rest} data-tip="Mute (M)" onClick={() => st().edit((d) => setResting(d, part.id, !rest))}>
          Mute
        </button>
        <button type="button" className={s.tab} aria-pressed={solo.includes(part.id)} data-tip="Solo (S)" onClick={() => st().set({ solo: solo.includes(part.id) ? solo.filter((x) => x !== part.id) : [...solo, part.id] })}>
          Solo
        </button>
        <button type="button" className={s.tab} aria-pressed={lock} data-tip="Nothing moves it, not even a new horizon (L)" onClick={() => st().edit((d) => toggleLock(d, part.id))}>
          Lock
        </button>
        <button type="button" className={s.tab} aria-pressed={part.leaveAs} data-tip="Only level and fades. No Bloom, moves or cuts." onClick={() => st().edit((d) => setLeaveAs(d, part.id, !part.leaveAs))}>
          Leave as is
        </button>
      </div>

      <h3>Its effects</h3>
      <div className={s.row}>
        <button type="button" className={s.tab} aria-pressed={racked} data-tip="A chain of its own, on the whole way through the song" onClick={() => toggleRack(part.id)}>
          {racked ? "Put the rack away" : chainOf(part).length ? "Open its rack" : "Add an effect"}
        </button>
        <span className={s.line}>
          {chainOf(part)
            .map((x) => `${device(x.device)?.name ?? x.device}${x.off ? " (off)" : ""}`)
            .join(", ")}
        </span>
      </div>

      <h3>Bloom</h3>
      {part.leaveAs ? (
        <p className={s.line}>Left as it was made.</p>
      ) : (
        <>
          <div className={s.row}>
            <button type="button" className={s.tab} aria-pressed={pen} data-tip="Draw the dial across the bars (B stays Blueprint)" onClick={() => st().set({ bloomPen: !pen })}>
              {pen ? "Done drawing" : "Draw the dial"}
            </button>
          </div>
          <div className={s.stages}>
            {OFF_STAGES.map((stage: Stage) => (
              <button
                key={stage}
                type="button"
                className={s.stageCard}
                aria-pressed={block?.stage === stage}
                disabled={!block}
                data-tip={STAGE_WORDS[stage]?.line}
                onClick={() => block && st().edit((d) => setStage(d, block.id, block.stage === stage ? NO_STAGE : stage))}
              >
                <StageArt stage={stage} />
                {STAGE_WORDS[stage]?.name}
              </button>
            ))}
          </div>
          <p className={s.line}>{block?.stage ? STAGE_WORDS[block.stage]?.line : "Exactly as it was made, unless drawn otherwise."}</p>
        </>
      )}

      <h3>Lay over it</h3>
      <div className={s.row}>
        {EFFECTS.map((e) => (
          <button key={e.id} type="button" className={s.tab} data-tip={e.line} disabled={!block || part.leaveAs} onClick={() => lay(e.id)}>
            {e.name}
          </button>
        ))}
      </div>
      {block?.effects.map((fx) => (
        <div key={fx.id} className={`${s.row} ${s.between}`}>
          <span>
            {EFFECTS.find((e) => e.id === fx.effect)?.name ?? fx.effect}, {fx.bars > 0 ? `${fx.bars} bars from ${block.bar + fx.at + 1}` : "all of it"}
          </span>
          <IconButton size="sm" icon="x" label="Lift it off" onClick={() => st().edit((d) => removeEffect(d, block.id, fx.id))} />
        </div>
      ))}

      {others.length > 0 && (
        <>
          <h3>Friends</h3>
          <div className={s.row}>
            {others.map((o) => (
              <button key={o.id} type="button" className={s.tab} aria-pressed={part.friends.includes(o.id)} data-tip="Friends like to play together when the land grows" onClick={() => st().edit((d) => friends(d, part.id, o.id))}>
                {o.name}
              </button>
            ))}
          </div>
        </>
      )}

      {block && !gather && (
        <>
          <h3>
            This stretch, bars {block.bar + 1} to {block.bar + block.bars}
          </h3>
          <div className={s.row}>
            <button type="button" className={s.tab} aria-pressed={stretchLock} onClick={() => st().edit((d) => toggleLock(d, block.id))}>
              Lock
            </button>
            <button
              type="button"
              className={s.tab}
              data-tip="Copy it after itself (D)"
              onClick={() => {
                const c = copyBlock(st().doc, block.id);
                st().edit(() => c.doc);
                st().select({ part: part.id, block: c.id });
                knock(0.5);
              }}
            >
              Copy
            </button>
            <button type="button" className={s.tab} data-tip="Cut at the walker (C)" disabled={!(bar > block.bar && bar < block.bar + block.bars)} onClick={() => st().edit((d) => splitBlock(d, block.id, bar))}>
              Cut here
            </button>
            <button type="button" className={s.tab} data-tip="Hold this idea twice as long while it slowly changes (G)" onClick={() => void linger(session, block.bar)}>
              Linger here
            </button>
            <button type="button" className={s.tab} data-tip="Delete" disabled={lock || stretchLock} onClick={() => st().edit((d) => removeBlock(d, block.id))}>
              Remove
            </button>
          </div>
        </>
      )}

      <div className={`${s.row} ${s.between}`}>
        <ShowInFolder path={part.path} />
        <button type="button" className={s.tab} onClick={() => void session.relink(part.id)} data-tip="Point it at a different file">
          Relink…
        </button>
        <button
          type="button"
          className={s.tab}
          onClick={() => {
            st().edit((d) => removePart(d, part.id));
            st().select(null);
          }}
          data-tip="Out of this piece. The file stays where it is."
        >
          Take it out
        </button>
      </div>
    </aside>
  );
}
