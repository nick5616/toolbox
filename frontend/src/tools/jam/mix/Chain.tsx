/** One stream's or stem's own effects: add, turn, reorder, bypass. */
import { PlainKnob } from "@/blocks/cabinet/PlainKnob";
import { formatParam, fromNorm, toNorm } from "@/blocks/cabinet/params";
import { DEVICES, device } from "@/blocks/dsp/registry";
import { IconButton } from "@/components";
import { mix, merged, useMix } from "./board";
import s from "./mix.module.css";

export function Chain({ target, title, onClose }: { target: string; title: string; onClose(): void }) {
  const chain = useMix((m) => m.chains[target]) ?? [];
  return (
    <div className={s.chain} role="group" aria-label={`Effects on ${title}`}>
      <header>
        <b>{title}</b>
        <select
          aria-label="Add an effect"
          value=""
          onChange={(e) => {
            if (e.target.value) mix.addFx(target, e.target.value);
          }}
        >
          <option value="">+ Add an effect</option>
          {[...DEVICES.values()]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
        </select>
        {!merged() && chain.length > 0 && <em>Set up, not heard yet in this build</em>}
        <IconButton icon="x" size="sm" variant="ghost" label="Close the effects" onClick={onClose} />
      </header>
      <ol>
        {chain.map((x, i) => {
          const d = device(x.device);
          return (
            <li key={x.id} data-off={x.off || undefined}>
              <div>
                <button type="button" aria-pressed={!x.off} title={x.off ? "Bypassed: click to hear it" : "On: click to bypass"} onClick={() => mix.setFx(target, x.id, { off: !x.off })}>
                  <i aria-hidden="true" />
                  {d?.name ?? x.device}
                </button>
                <button type="button" aria-label={`Move ${d?.name} earlier`} disabled={i === 0} onClick={() => mix.moveFx(target, x.id, i - 1)}>
                  ◂
                </button>
                <button type="button" aria-label={`Move ${d?.name} later`} disabled={i === chain.length - 1} onClick={() => mix.moveFx(target, x.id, i + 1)}>
                  ▸
                </button>
                <button type="button" aria-label={`Remove ${d?.name}`} onClick={() => mix.removeFx(target, x.id)}>
                  ✕
                </button>
              </div>
              <div className={s.knobs}>
                {d?.params.slice(0, 5).map((p) => {
                  const v = x.params[p.id] ?? p.def;
                  return <PlainKnob key={p.id} label={p.label} tip={p.tip} value={toNorm(p, v)} text={formatParam(p, v)} onChange={(n) => mix.setFx(target, x.id, { params: { ...x.params, [p.id]: fromNorm(p, n) } })} />;
                })}
              </div>
            </li>
          );
        })}
        {!chain.length && <li className={s.none}>Nothing on it. The sound goes straight through.</li>}
      </ol>
    </div>
  );
}
