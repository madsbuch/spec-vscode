// A story, a requirement or a value, as shown and edited on the page.
import { useState } from "react";
import type { Level, RequirementView, Scalar, StoryView, ValueType, ValueView } from "../editor/protocol";
import { VALUE_TYPES } from "../editor/protocol";
import { useForm, useSubmit, useView } from "./bridge";
import { Banners, CitationBadge, CitationList, cls, DeprecateForm, IdButton, InlineEdit, JsonButton, Problems, RefRow, Text } from "./parts";

type Mode = "view" | "edit" | "deprecate";

interface Extra {
  readonly label: string;
  readonly onClick: () => void;
}

function EntryActions({ id, deprecated, onEdit, onDeprecate, extra = [] }: { id: string; deprecated: boolean; onEdit?: () => void; onDeprecate: () => void; extra?: readonly Extra[] }) {
  return (
    <span className="actions">
      {deprecated
        ? null
        : extra.map((x) => (
            <button key={x.label} className="link" onClick={x.onClick}>
              {x.label}
            </button>
          ))}
      {deprecated || onEdit === undefined ? null : (
        <button className="link" onClick={onEdit}>
          Edit
        </button>
      )}
      {deprecated ? null : (
        <button className="link" onClick={onDeprecate}>
          Deprecate
        </button>
      )}
      <JsonButton entryId={id} />
    </span>
  );
}

const LEVEL_WORDS: Record<Level, string> = { must: "must", should: "should", may: "may" };

export function RequirementCard({ r, revealed }: { r: RequirementView; revealed: boolean }) {
  const { coverage } = useView();
  const [mode, setMode] = useState<Mode>("view");
  const [showCitations, setShowCitations] = useState(false);
  const [relating, setRelating] = useState(false);
  const deprecated = r.deprecation !== undefined;
  const subject = { kind: "requirement", id: r.id } as const;
  return (
    <article id={`entry-${r.id}`} className={cls("entry", deprecated && "deprecated", r.waived !== undefined && "waived", revealed && "flash")}>
      <header className="entry-head">
        <IdButton id={r.id} />
        {r.level === "must" ? null : <span className={`badge level-${r.level}`}>{LEVEL_WORDS[r.level]}</span>}
        {r.version > 1 ? <span className="badge" title={`Version ${r.version}`}>v{r.version}</span> : null}
        {coverage && !deprecated && r.waived === undefined ? (
          <CitationBadge citations={r.citations} open={showCitations} onToggle={() => { setShowCitations(!showCitations); }} />
        ) : null}
        <span className="spacer" />
        <EntryActions id={r.id} deprecated={deprecated} onEdit={() => { setMode("edit"); }} onDeprecate={() => { setMode("deprecate"); }} extra={[{ label: "Relate", onClick: () => { setRelating(true); } }]} />
      </header>
      {showCitations ? <CitationList citations={r.citations} /> : null}
      {mode === "edit" ? <RequirementEdit r={r} onClose={() => { setMode("view"); }} /> : <Text className="entry-text" text={r.text} />}
      {mode === "deprecate" ? <DeprecateForm subject={subject} onClose={() => { setMode("view"); }} /> : null}
      <Banners deprecation={r.deprecation} waived={r.waived} subject={subject} />
      <Problems problems={r.problems} />
      <RefRow label="Related" refs={r.related} subject={deprecated ? undefined : subject} adding={relating} onAdding={setRelating} hideEmpty />
      <RefRow label="Referred to by" refs={r.incoming} />
      {r.history.length > 0 ? (
        <details className="history">
          <summary>
            {r.history.length === 1 ? "1 earlier version" : `${r.history.length} earlier versions`}
          </summary>
          <ol>
            {[...r.history].reverse().map((h) => (
              <li key={h.version}>
                <div className="history-head">
                  v{h.version}
                  {h.level === undefined || h.level === "must" ? null : <span className="badge">{h.level}</span>}
                  {h.date === undefined ? null : <span className="date">until {h.date}</span>}
                </div>
                <Text className="history-text" text={h.text} />
                {h.reason === undefined ? null : <div className="reason">Why it changed: {h.reason}</div>}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </article>
  );
}

function RequirementEdit({ r, onClose }: { r: RequirementView; onClose: () => void }) {
  const submit = useSubmit(`${r.text}|${r.level}|${r.version}`, onClose);
  const [text, setText] = useState(r.text);
  const [level, setLevel] = useState<Level>(r.level);
  const [reason, setReason] = useState("");
  const levelChanged = level !== r.level;
  const newVersion = reason.trim() !== "";
  const unchanged = text.trim() === r.text && !levelChanged;
  const save = (): void => {
    if (unchanged) onClose();
    else submit({ op: "setRequirement", id: r.id, text, level, reason: newVersion ? reason : undefined });
  };
  return (
    <div className="form">
      <textarea
        autoFocus
        rows={Math.max(2, Math.ceil(text.length / 80) + 1)}
        value={text}
        onChange={(e) => { setText(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
          else if (e.key === "Escape") onClose();
        }}
      />
      <div className="form-row">
        <label className="inline">
          Level
          <select value={level} onChange={(e) => { setLevel(e.target.value === "should" ? "should" : e.target.value === "may" ? "may" : "must"); }}>
            <option value="must">must</option>
            <option value="should">should</option>
            <option value="may">may</option>
          </select>
        </label>
      </div>
      <label>
        Does what it promises change? Then say why, and it becomes version {r.version + 1}.
        <input value={reason} onChange={(e) => { setReason(e.target.value); }} placeholder={levelChanged ? "A new level always changes what is promised: why?" : "Leave empty for a wording fix: a typo, a clearer phrase."} />
      </label>
      <p className="hint">When in doubt whether the meaning changed, it did.</p>
      <div className="form-buttons">
        <button className="primary" onClick={save} disabled={levelChanged && !newVersion}>
          {unchanged ? "Done" : newVersion ? `Save as version ${r.version + 1}` : "Save wording fix"}
        </button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

export function StoryCard({ s, revealed }: { s: StoryView; revealed: boolean }) {
  const [mode, setMode] = useState<Mode>("view");
  const [relating, setRelating] = useState(false);
  const [linking, setLinking] = useState(false);
  const deprecated = s.deprecation !== undefined;
  const subject = { kind: "story", id: s.id } as const;
  return (
    <article id={`entry-${s.id}`} className={cls("entry story", deprecated && "deprecated", s.waived !== undefined && "waived", revealed && "flash")}>
      <header className="entry-head">
        <IdButton id={s.id} />
        <span className="spacer" />
        <EntryActions
          id={s.id}
          deprecated={deprecated}
          onEdit={() => { setMode("edit"); }}
          onDeprecate={() => { setMode("deprecate"); }}
          extra={[
            { label: "Add requirement", onClick: () => { setLinking(true); } },
            { label: "Relate", onClick: () => { setRelating(true); } },
          ]}
        />
      </header>
      {mode === "edit" ? (
        <StoryEdit s={s} onClose={() => { setMode("view"); }} />
      ) : (
        <p className="story-text">
          As <em>{s.as}</em>, I want <em>{s.want}</em>
          {s.soThat === undefined ? null : (
            <>
              , so that <em>{s.soThat}</em>
            </>
          )}
          .
        </p>
      )}
      {mode === "deprecate" ? <DeprecateForm subject={subject} onClose={() => { setMode("view"); }} /> : null}
      <Banners deprecation={s.deprecation} waived={s.waived} subject={subject} />
      <Problems problems={s.problems} />
      <RefRow label="Made true by" refs={s.requirements} subject={deprecated ? undefined : subject} field="requirements" kinds={["requirement"]} adding={linking} onAdding={setLinking} hideEmpty />
      <RefRow label="Related" refs={s.related} subject={deprecated ? undefined : subject} adding={relating} onAdding={setRelating} hideEmpty />
    </article>
  );
}

function StoryFields({ as, want, soThat, set }: { as: string; want: string; soThat: string; set: (field: "as" | "want" | "soThat", value: string) => void }) {
  return (
    <div className="story-fields">
      <label>
        As
        <input autoFocus value={as} onChange={(e) => { set("as", e.target.value); }} placeholder="a commuter sending a file from a train" />
      </label>
      <label>
        I want
        <input value={want} onChange={(e) => { set("want", e.target.value); }} placeholder="the upload to survive the tunnel" />
      </label>
      <label>
        so that <span className="hint">(optional)</span>
        <input value={soThat} onChange={(e) => { set("soThat", e.target.value); }} placeholder="I don't have to start it again" />
      </label>
    </div>
  );
}

function StoryEdit({ s, onClose }: { s: StoryView; onClose: () => void }) {
  const submit = useSubmit(`${s.as}|${s.want}|${s.soThat ?? ""}`, onClose);
  const [fields, setFields] = useState({ as: s.as, want: s.want, soThat: s.soThat ?? "" });
  return (
    <div className="form">
      <StoryFields {...fields} set={(field, value) => { setFields({ ...fields, [field]: value }); }} />
      <p className="hint">A story has no versions: reword it freely.</p>
      <div className="form-buttons">
        <button className="primary" onClick={() => { submit({ op: "setStory", id: s.id, ...fields }); }}>
          Save
        </button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

function parseScalar(type: string, raw: string): Scalar {
  if (type === "number") return raw.trim() === "" ? Number.NaN : Number(raw);
  if (type === "list") return raw.split(/[,\n]/).map((s) => s.trim()).filter((s) => s !== "");
  return type === "text" ? raw : raw.trim();
}

const rawOf = (value: Scalar): string => (Array.isArray(value) ? value.join(", ") : String(value));

const isHex = (s: string): boolean => /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s);

function Swatch({ color }: { color: string }) {
  return isHex(color) ? <span className="swatch" style={{ background: color }} /> : null;
}

export function ValueCard({ v, revealed }: { v: ValueView; revealed: boolean }) {
  const [mode, setMode] = useState<Mode>("view");
  const [relating, setRelating] = useState(false);
  const [describing, setDescribing] = useState(false);
  const deprecated = v.deprecation !== undefined;
  const subject = { kind: "value", id: v.id } as const;
  return (
    <article id={`entry-${v.id}`} className={cls("entry value", deprecated && "deprecated", v.waived !== undefined && "waived", revealed && "flash")}>
      <header className="entry-head">
        <IdButton id={v.id} />
        <span className="badge">{v.type}</span>
        <span className="spacer" />
        <EntryActions
          id={v.id}
          deprecated={deprecated}
          onEdit={() => { setMode("edit"); }}
          onDeprecate={() => { setMode("deprecate"); }}
          extra={[...(v.description === undefined ? [{ label: "Describe", onClick: () => { setDescribing(true); } }] : []), { label: "Relate", onClick: () => { setRelating(true); } }]}
        />
      </header>
      {mode === "edit" ? (
        <ValueEdit v={v} onClose={() => { setMode("view"); }} />
      ) : (
        <div className="value-line">
          {v.type === "color" && typeof v.value === "string" ? <Swatch color={v.value} /> : null}
          <span className={cls("value-shown", v.override !== undefined && "overridden")}>{v.display}</span>
          {v.dark === undefined ? null : (
            <span className="dark">
              dark <Swatch color={v.dark} />
              <span className="value-shown">{v.dark}</span>
            </span>
          )}
          {v.override === undefined ? null : (
            <span className="override" title={v.override.reason}>
              in this product: <span className="value-shown">{v.override.display}</span>
              {v.override.reason === undefined ? null : <span className="reason"> ({v.override.reason})</span>}
            </span>
          )}
        </div>
      )}
      {mode === "deprecate" ? <DeprecateForm subject={subject} onClose={() => { setMode("view"); }} /> : null}
      {v.description === undefined && !describing ? null : (
        <InlineEdit
          className="value-description"
          value={v.description ?? ""}
          formKey={v.description ?? ""}
          placeholder="What it is for, in a line"
          initialOpen={v.description === undefined}
          onClose={() => { setDescribing(false); }}
          onSave={(description) => ({ op: "setValueDescription", id: v.id, description })}
        >
          {v.description === undefined ? null : <Text text={v.description} />}
        </InlineEdit>
      )}
      <Banners deprecation={v.deprecation} waived={v.waived} subject={subject} />
      <Problems problems={v.problems} />
      <RefRow label="Related" refs={v.related} subject={deprecated ? undefined : subject} adding={relating} onAdding={setRelating} hideEmpty />
      <RefRow label="Used by" refs={v.incoming} />
      {v.history.length > 0 ? (
        <details className="history">
          <summary>{v.history.length === 1 ? "1 earlier value" : `${v.history.length} earlier values`}</summary>
          <ol>
            {[...v.history].reverse().map((h, i) => (
              <li key={i}>
                <span className="value-shown">{h.display}</span>
                {h.date === undefined ? null : <span className="date"> until {h.date}</span>}
                {h.reason === undefined ? null : <div className="reason">Why it changed: {h.reason}</div>}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </article>
  );
}

function ValueEdit({ v, onClose }: { v: ValueView; onClose: () => void }) {
  const submit = useSubmit(`${rawOf(v.value)}|${v.dark ?? ""}`, onClose);
  const [raw, setRaw] = useState(rawOf(v.value));
  const [dark, setDark] = useState(v.dark ?? "");
  const [reason, setReason] = useState("");
  return (
    <div className="form">
      <div className="form-row">
        <label className="inline grow">
          Value{v.unit === undefined ? "" : ` (${v.unit})`}
          <input autoFocus value={raw} onChange={(e) => { setRaw(e.target.value); }} placeholder={v.type === "list" ? "names, separated by commas" : v.type} />
        </label>
        {v.type === "color" ? (
          <label className="inline">
            Dark
            <input value={dark} onChange={(e) => { setDark(e.target.value); }} placeholder="#rrggbb (optional)" />
          </label>
        ) : null}
      </div>
      <label>
        Why does it change? <span className="hint">What it was is kept, with this reason.</span>
        <input value={reason} onChange={(e) => { setReason(e.target.value); }} />
      </label>
      <div className="form-buttons">
        <button className="primary" disabled={reason.trim() === ""} onClick={() => { submit({ op: "setValue", id: v.id, value: parseScalar(v.type, raw), dark: v.type === "color" ? dark : undefined, reason }); }}>
          Save
        </button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

/** "+ Requirement", "+ Story", "+ Value", and the form behind it. */
export function AddEntry({ kind, count }: { kind: "requirement" | "story" | "value"; count: number }) {
  const { suggest } = useView();
  const form = useForm(String(count));
  const [id, setId] = useState("");
  const [text, setText] = useState("");
  const [level, setLevel] = useState<Level>("must");
  const [story, setStory] = useState({ as: "", want: "", soThat: "" });
  const [type, setType] = useState<ValueType>("text");
  const [raw, setRaw] = useState("");
  const [unit, setUnit] = useState("");
  const [description, setDescription] = useState("");

  if (!form.open) {
    return (
      <button
        className="add-entry"
        onClick={() => {
          setId(suggest[kind]);
          setText("");
          setRaw("");
          setDescription("");
          setStory({ as: "", want: "", soThat: "" });
          form.setOpen(true);
        }}
      >
        + {kind === "requirement" ? "Requirement" : kind === "story" ? "User story" : "Value"}
      </button>
    );
  }
  const submit = (): void => {
    if (kind === "requirement") form.submit({ op: "addRequirement", id, text, level });
    else if (kind === "story") form.submit({ op: "addStory", id, ...story });
    else form.submit({ op: "addValue", id, type, value: parseScalar(type, raw), unit, description });
  };
  return (
    <div className="form add-form">
      <div className="form-row">
        <label className="inline">
          Id
          <input className="mono" value={id} onChange={(e) => { setId(e.target.value); }} placeholder={kind === "value" ? "retry.max" : "RET-1"} />
        </label>
        {kind === "requirement" ? (
          <label className="inline">
            Level
            <select value={level} onChange={(e) => { setLevel(e.target.value === "should" ? "should" : e.target.value === "may" ? "may" : "must"); }}>
              <option value="must">must</option>
              <option value="should">should</option>
              <option value="may">may</option>
            </select>
          </label>
        ) : null}
        {kind === "value" ? (
          <label className="inline">
            Type
            <select value={type} onChange={(e) => { setType(VALUE_TYPES.find((t) => t === e.target.value) ?? "text"); }}>
              {VALUE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {kind === "requirement" ? (
        <>
          <textarea
            autoFocus
            rows={2}
            value={text}
            placeholder="One statement that can be checked against the product."
            onChange={(e) => { setText(e.target.value); }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
              else if (e.key === "Escape") form.setOpen(false);
            }}
          />
          <p className="hint">Before adding one, look among the deprecated requirements for the same idea: its reason says why it was dropped.</p>
        </>
      ) : null}
      {kind === "story" ? <StoryFields {...story} set={(field, value) => { setStory({ ...story, [field]: value }); }} /> : null}
      {kind === "value" ? (
        <div className="form-row">
          <label className="inline grow">
            Value
            <input autoFocus value={raw} onChange={(e) => { setRaw(e.target.value); }} placeholder={PLACEHOLDERS[type]} />
          </label>
          {type === "number" ? (
            <label className="inline">
              Unit
              <input value={unit} onChange={(e) => { setUnit(e.target.value); }} placeholder="times" />
            </label>
          ) : null}
        </div>
      ) : null}
      {kind === "value" ? (
        <label>
          What it is for <span className="hint">(optional)</span>
          <input value={description} onChange={(e) => { setDescription(e.target.value); }} />
        </label>
      ) : null}
      <div className="form-buttons">
        <button className="primary" onClick={submit}>
          Add
        </button>
        <button onClick={() => { form.setOpen(false); }}>Cancel</button>
      </div>
    </div>
  );
}

const PLACEHOLDERS: Record<ValueType, string> = {
  color: "#0969da",
  dimension: "16px",
  duration: "250ms",
  number: "5",
  text: "Wording",
  font: "Inter, system-ui, sans-serif",
  list: "owner, editor, viewer",
};
