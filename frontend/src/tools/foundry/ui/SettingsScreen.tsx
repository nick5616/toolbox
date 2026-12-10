/**
 * Foundry's settings (SPEC §12.3, §5.10): the repos folder and Claude path, how many agents work at once, budgets
 * (API spend only), the model/effort/cap for each kind of run, the critic, fix loops, Scout, billing and the Studio
 * default. Changes are kept in a draft and saved together; the API key is never shown, only its last 4 characters.
 */
import { useEffect, useState } from "react";
import { Button, Select, Stepper, Switch, TextField, toast } from "@/components";
import { FoundryService, type FoundrySettings } from "@/lib/api";
import { useDisplayPath } from "@/lib/displayPath";
import { useFoundry } from "@/foundry/state";
import { act } from "./act";
import { Chip, Tablet } from "./kit";
import { DEFAULT_MODELS, EFFORT_CHOICES, KIND_ROWS, MODEL_CHOICES, rowValue, withRow } from "./settingsDefaults";
import styles from "./settings.module.css";

type Critic = "off" | "large" | "always";
type Scout = "off" | "weekly" | "monthly";

const round2 = (n: number) => Math.round(n * 100) / 100;

function choices(list: readonly string[], current: string): Array<{ value: string; label: string }> {
  const all = list.includes(current) ? list : [...list, current];
  return all.map((v) => ({ value: v, label: v }));
}

export function SettingsScreen() {
  const saved = useFoundry((s) => s.settings);
  const [draft, setDraft] = useState<FoundrySettings | null>(saved);
  const shown = useDisplayPath();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!saved) void useFoundry.getState().refreshSettings();
  }, [saved]);
  // The billing fields change outside the draft (key paste / remove): keep them current.
  useEffect(() => {
    setDraft((d) => (d && saved ? { ...d, apiKeySource: saved.apiKeySource, apiKeyHint: saved.apiKeyHint } : (d ?? saved)));
  }, [saved?.apiKeySource, saved?.apiKeyHint, saved]);

  if (!draft || !saved) return <div className={styles.page}>Loading settings…</div>;
  const dirty = JSON.stringify({ ...draft, apiKeyHint: "", paused: false }) !== JSON.stringify({ ...saved, apiKeyHint: "", paused: false });
  const set = <K extends keyof FoundrySettings>(k: K, v: FoundrySettings[K]) => setDraft({ ...draft, [k]: v });

  const save = async () => {
    setBusy(true);
    const out = await act("Couldn't save the settings", () => FoundryService.SaveSettings(draft));
    setBusy(false);
    if (!out) return;
    useFoundry.setState({ settings: out });
    setDraft(out);
    toast({ tone: "success", title: "Settings saved", duration: 2500 });
  };
  const saveKey = async () => {
    const out = await act("Couldn't store the key", () => FoundryService.SetAPIKey(key.trim()));
    if (!out) return;
    setKey("");
    useFoundry.setState({ settings: out });
    toast({ tone: "success", title: "API key stored", description: `Ends in ${out.apiKeyHint}`, duration: 3000 });
  };
  const removeKey = async () => {
    const out = await act("Couldn't remove the key", () => FoundryService.SetAPIKey(""));
    if (!out) return;
    useFoundry.setState({ settings: out });
    toast({ title: "API key removed", duration: 3000 });
  };
  const changeFolder = () => void act("Couldn't set the repos folder", () => FoundryService.ChooseReposFolder());

  return (
    <div className={styles.page} data-testid="foundry-settings">
      <div className={styles.col}>
        <section className={styles.group} aria-label="Folders">
          <h2 className={styles.h}>Where things are</h2>
          <div className={styles.row}>
            <span className={styles.label}>Repos folder</span>
            <span className={styles.value} data-tip={draft.reposFolder ? shown(draft.reposFolder) : ""}>
              {draft.reposFolder ? shown(draft.reposFolder) : "Not chosen yet"}
            </span>
            <Button size="sm" variant="secondary" onClick={changeFolder}>
              Change…
            </Button>
          </div>
          <div className={styles.row}>
            <label className={styles.label} htmlFor="fd-claude-path">
              Claude Code
            </label>
            <TextField id="fd-claude-path" mono size="sm" placeholder="Found on your PATH" value={draft.claudePath} onChange={(e) => set("claudePath", e.target.value)} wrapperClassName={styles.grow} />
          </div>
        </section>

        <section className={styles.group} aria-label="Factory">
          <h2 className={styles.h}>The factory</h2>
          <div className={styles.grid}>
            <label className={styles.cell}>
              <span className={styles.label}>Agents at once</span>
              <Stepper value={draft.maxAgents} min={1} max={8} onChange={(v) => set("maxAgents", v)} aria-label="Agents at once" />
            </label>
            <label className={styles.cell}>
              <span className={styles.label}>Specs ahead</span>
              <Stepper value={draft.specAhead} min={0} max={10} onChange={(v) => set("specAhead", v)} aria-label="Specs ahead" data-tip="How many items get a spec while you review others" />
            </label>
            <label className={styles.cell}>
              <span className={styles.label}>Fix loops</span>
              <Stepper value={draft.maxFixLoops} min={1} max={8} onChange={(v) => set("maxFixLoops", v)} aria-label="Fix loops" data-tip="Failed verifications before Foundry escalates or gives up" />
            </label>
            <div className={styles.cell}>
              <span className={styles.label} id="fd-critic">
                Critic
              </span>
              <Select
                size="sm"
                aria-labelledby="fd-critic"
                value={(draft.critic || "large") as Critic}
                onChange={(v) => set("critic", v)}
                options={[
                  { value: "off", label: "Off" },
                  { value: "large", label: "Large items" },
                  { value: "always", label: "Always" },
                ]}
              />
            </div>
          </div>
          <Switch checked={draft.escalate} onChange={(v) => set("escalate", v)} label="Escalate a stubborn fix to Opus once" tip="After the fix loops fail, one Opus attempt forked from the build session" />
          <Switch checked={draft.studio} onChange={(v) => set("studio", v)} label="Open in Studio mode" tip="Foundry takes the whole window, hiding the sidebar and top bar" />
          <div className={styles.cell}>
            <span className={styles.label} id="fd-scout">
              Scout (looks for improvements to the playbook; you approve every change)
            </span>
            <span className={styles.inline}>
              <Select
                size="sm"
                aria-labelledby="fd-scout"
                value={(draft.scout || "off") as Scout}
                onChange={(v) => set("scout", v)}
                options={[
                  { value: "off", label: "Off" },
                  { value: "weekly", label: "Weekly" },
                  { value: "monthly", label: "Monthly" },
                ]}
              />
              <Button size="sm" variant="secondary" icon="radio" data-tip="Run Scout once now" onClick={() => void act("Couldn't start Scout", () => FoundryService.StartScout())}>
                Run now
              </Button>
            </span>
          </div>
        </section>

        <section className={styles.group} aria-label="Budgets">
          <h2 className={styles.h}>Budgets</h2>
          <p className={styles.note}>These count API spend only. Runs on your Max plan are never stopped by a budget.</p>
          <div className={styles.grid}>
            <label className={styles.cell}>
              <span className={styles.label}>Per item</span>
              <Stepper value={draft.itemUsd} min={1} max={500} step={1} unit="$" onChange={(v) => set("itemUsd", v)} aria-label="Budget per item in dollars" />
            </label>
            <label className={styles.cell}>
              <span className={styles.label}>Per day</span>
              <Stepper value={draft.dailyUsd} min={1} max={2000} step={5} unit="$" onChange={(v) => set("dailyUsd", v)} aria-label="Budget per day in dollars" />
            </label>
          </div>
        </section>

        <section className={styles.group} aria-label="Models">
          <div className={styles.hrow}>
            <h2 className={styles.h}>Models</h2>
            <Button size="sm" variant="ghost" data-tip="Put every model, effort and cap back to Foundry's defaults" onClick={() => set("defaults", structuredClone(DEFAULT_MODELS) as FoundrySettings["defaults"])}>
              Reset to defaults
            </Button>
          </div>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Run</th>
                <th scope="col">Model</th>
                <th scope="col">Effort</th>
                <th scope="col">Cap per run</th>
              </tr>
            </thead>
            <tbody>
              {KIND_ROWS.map((r) => {
                const v = rowValue(draft.defaults, r.kind);
                return (
                  <tr key={r.kind}>
                    <th scope="row" data-tip={r.tip}>
                      {r.label}
                    </th>
                    <td>
                      <Select size="sm" aria-label={`${r.label} model`} value={v.model} options={choices(MODEL_CHOICES, v.model)} onChange={(m) => set("defaults", withRow(draft.defaults, r.kind, { model: m }))} />
                    </td>
                    <td>
                      <Select size="sm" aria-label={`${r.label} effort`} value={v.effort} options={choices(EFFORT_CHOICES, v.effort)} onChange={(m) => set("defaults", withRow(draft.defaults, r.kind, { effort: m }))} />
                    </td>
                    <td>
                      <Stepper value={v.cap} min={0.1} max={50} step={0.5} unit="$" aria-label={`${r.label} cap in dollars`} onChange={(c) => set("defaults", withRow(draft.defaults, r.kind, { cap: round2(c) }))} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        <section className={styles.group} aria-label="Billing">
          <h2 className={styles.h}>Billing</h2>
          <Tablet tone="pearl" title="Your Max plan comes first">
            Runs use your Claude login. When the plan's usage limit is reached, Foundry pauses its use of the plan until it resets and, only if you give it a key below, carries on with your API key.
          </Tablet>
          <div role="radiogroup" aria-label="API key source" className={styles.radios}>
            {(
              [
                ["", "No API key: wait for the plan to reset"],
                ["env", "Use ANTHROPIC_API_KEY from my environment"],
                ["stored", "Use a key I paste here"],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className={styles.radio}>
                <input type="radio" name="fd-key-source" checked={draft.apiKeySource === v} disabled={v === "stored" && !saved.apiKeyHint} onChange={() => set("apiKeySource", v)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
          <div className={styles.row}>
            <label className={styles.label} htmlFor="fd-key">
              API key
            </label>
            <TextField
              id="fd-key"
              type="password"
              mono
              size="sm"
              autoComplete="off"
              placeholder={saved.apiKeyHint ? `Stored, ends in ${saved.apiKeyHint}` : "sk-ant-…"}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              wrapperClassName={styles.grow}
            />
            <Button size="sm" variant="secondary" disabled={key.trim() === ""} data-tip={key.trim() === "" ? "Paste a key first" : "Store this key on this computer only"} onClick={() => void saveKey()}>
              Save key
            </Button>
            {saved.apiKeyHint && (
              <Button size="sm" variant="ghost" data-tip="Delete the stored key" onClick={() => void removeKey()}>
                Remove
              </Button>
            )}
          </div>
          <p className={styles.note}>
            The key is stored in this workspace's Foundry folder, never in settings or logs.{" "}
            {saved.apiKeyHint && <Chip tone="pearl">Stored key ends in {saved.apiKeyHint}</Chip>}
          </p>
        </section>
      </div>
      {dirty && (
        <div className={styles.bar} role="region" aria-label="Unsaved changes">
          <span>You have unsaved changes.</span>
          <Button size="sm" variant="ghost" onClick={() => setDraft(saved)}>
            Revert
          </Button>
          <Button size="sm" variant="primary" loading={busy} onClick={() => void save()}>
            Save
          </Button>
        </div>
      )}
    </div>
  );
}
