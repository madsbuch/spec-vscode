// Small pieces the page is made of.
import { Fragment, useId, useState, type KeyboardEvent, type ReactNode } from "react";
import type { CitationView, DeprecationView, RefOption, RefView, Subject } from "../editor/protocol";
import { edit, send, useForm, useView } from "./bridge";

export const cls = (...names: (string | false | undefined)[]): string => names.filter((n) => n !== false && n !== undefined && n !== "").join(" ");

/** Inline text: `backticks` are code, and a named value shows what it is. */
export function Inline({ text }: { text: string }) {
  const { valueNames } = useView();
  const parts = text.split(/`([^`]+)`/);
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 0) return <Fragment key={i}>{part}</Fragment>;
        const value = valueNames[part];
        return (
          <Fragment key={i}>
            <code>{part}</code>
            {value === undefined ? null : <span className="value-name" title={`${part} is ${value}`}>{value}</span>}
          </Fragment>
        );
      })}
    </>
  );
}

/** The format's plain text: a blank line starts a paragraph, lines starting with "- " are a list. */
export function Text({ text, className }: { text: string; className?: string }) {
  const paragraphs = text.split(/\n\s*\n/);
  return (
    <div className={cls("prose", className)}>
      {paragraphs.map((p, i) => {
        const lines = p.split("\n");
        const blocks: ReactNode[] = [];
        let list: string[] = [];
        let plain: string[] = [];
        const flush = (): void => {
          if (plain.length > 0) {
            blocks.push(
              <p key={`p${blocks.length}`}>
                {plain.map((line, j) => (
                  <Fragment key={j}>
                    {j > 0 ? <br /> : null}
                    <Inline text={line} />
                  </Fragment>
                ))}
              </p>,
            );
            plain = [];
          }
          if (list.length > 0) {
            blocks.push(
              <ul key={`u${blocks.length}`}>
                {list.map((item, j) => (
                  <li key={j}>
                    <Inline text={item} />
                  </li>
                ))}
              </ul>,
            );
            list = [];
          }
        };
        for (const line of lines) {
          if (line.startsWith("- ")) {
            if (plain.length > 0) flush();
            list.push(line.slice(2));
          } else {
            if (list.length > 0) flush();
            plain.push(line);
          }
        }
        flush();
        return <Fragment key={i}>{blocks}</Fragment>;
      })}
    </div>
  );
}

const isSave = (e: KeyboardEvent, multiline: boolean): boolean => e.key === "Enter" && (!multiline || e.metaKey || e.ctrlKey);

/** Shows `children`; a click on the pencil edits `value` in place. */
export function InlineEdit({
  value,
  formKey,
  onSave,
  multiline = false,
  placeholder,
  children,
  className,
  initialOpen = false,
  onClose,
}: {
  initialOpen?: boolean;
  onClose?: () => void;
  value: string;
  formKey: string;
  onSave: (value: string) => Parameters<typeof edit>[0];
  multiline?: boolean;
  placeholder: string;
  children: ReactNode;
  className?: string;
}) {
  const form = useForm(formKey, initialOpen, onClose);
  const [draft, setDraft] = useState(value);
  if (!form.open) {
    return (
      <div className={cls("inline-edit", className)}>
        {children}
        <button
          className="pencil"
          title={`Edit ${placeholder.toLowerCase()}`}
          onClick={() => {
            setDraft(value);
            form.setOpen(true);
          }}
        >
          ✎
        </button>
      </div>
    );
  }
  const save = (): void => {
    if (draft === value) form.setOpen(false);
    else form.submit(onSave(draft));
  };
  const keys = (e: KeyboardEvent): void => {
    if (isSave(e, multiline)) {
      e.preventDefault();
      save();
    } else if (e.key === "Escape") form.setOpen(false);
  };
  return (
    <div className={cls("inline-edit editing", className)}>
      {multiline ? (
        <textarea autoFocus value={draft} placeholder={placeholder} rows={Math.max(3, draft.split("\n").length + 1)} onChange={(e) => { setDraft(e.target.value); }} onKeyDown={keys} />
      ) : (
        <input autoFocus value={draft} placeholder={placeholder} onChange={(e) => { setDraft(e.target.value); }} onKeyDown={keys} />
      )}
      <div className="form-buttons">
        <button className="primary" onClick={save}>Save</button>
        <button onClick={() => { form.setOpen(false); }}>Cancel</button>
        <span className="hint">{multiline ? "⌘↵ to save, Esc to cancel" : "↵ to save, Esc to cancel"}</span>
      </div>
    </div>
  );
}

export function Chip({ refView, onRemove }: { refView: RefView; onRemove?: () => void }) {
  const open = (): void => {
    if (refView.file !== undefined) send({ type: "open", file: refView.file, entryId: refView.entryId });
  };
  return (
    <span className={cls("chip", refView.broken && "broken", refView.entryId === undefined && !refView.broken && "item-chip")} title={refView.broken ? `${refView.text} isn't in the spec` : refView.hint}>
      <button className="chip-label" onClick={open} disabled={refView.file === undefined}>
        {refView.label}
      </button>
      {onRemove === undefined ? null : (
        <button className="chip-remove" title={`Remove ${refView.text}`} onClick={onRemove}>
          ×
        </button>
      )}
    </span>
  );
}

/** Picks something to point at, by id or by words. */
export function RefPicker({
  kinds,
  placeholder,
  onPick,
  onCancel,
}: {
  kinds: readonly RefOption["kind"][];
  placeholder: string;
  onPick: (ref: string) => void;
  onCancel: () => void;
}) {
  const { options } = useView();
  const list = useId();
  const [draft, setDraft] = useState("");
  const choices = options.filter((o) => kinds.includes(o.kind));
  const pick = (): void => {
    const typed = draft.trim();
    if (typed === "") return;
    // A bare id is a requirement, story or value: "#ID".
    const known = choices.find((o) => o.ref === typed || o.ref === `#${typed}`);
    onPick(known?.ref ?? typed);
  };
  return (
    <span className="ref-picker">
      <input
        autoFocus
        list={list}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => { setDraft(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            pick();
          } else if (e.key === "Escape") onCancel();
        }}
        onBlur={() => { if (draft.trim() === "") onCancel(); }}
      />
      <datalist id={list}>
        {choices.map((o) => (
          <option key={o.ref} value={o.ref} label={o.label} />
        ))}
      </datalist>
    </span>
  );
}

/** A labelled row of pointers, with adding and removing when `subject` is given. */
export function RefRow({
  label,
  refs,
  subject,
  field = "related",
  kinds = ["item", "story", "requirement", "value"],
  adding: addingProp,
  onAdding,
  hideEmpty = false,
}: {
  label: string;
  refs: readonly RefView[];
  subject?: Subject;
  field?: "related" | "requirements";
  kinds?: readonly RefOption["kind"][];
  /** Whether the picker is open, when the caller opens it (from an action). */
  adding?: boolean;
  onAdding?: (adding: boolean) => void;
  /** Show nothing while there is nothing, until adding. */
  hideEmpty?: boolean;
}) {
  const [ownAdding, setOwnAdding] = useState(false);
  const adding = addingProp ?? ownAdding;
  const setAdding = onAdding ?? setOwnAdding;
  if (refs.length === 0 && (subject === undefined || (hideEmpty && !adding))) return null;
  return (
    <div className={cls("ref-row", refs.length === 0 && "empty")}>
      <span className="ref-label">{label}</span>
      {refs.map((r) => (
        <Chip
          key={r.text}
          refView={r}
          onRemove={subject === undefined ? undefined : () => { edit({ op: "removeRef", subject, field, ref: r.text }); }}
        />
      ))}
      {subject === undefined ? null : adding ? (
        <RefPicker
          kinds={kinds}
          placeholder={field === "requirements" ? "#ID of a requirement" : "#ID or item"}
          onCancel={() => { setAdding(false); }}
          onPick={(ref) => {
            edit({ op: "addRef", subject, field, ref });
            setAdding(false);
          }}
        />
      ) : hideEmpty && refs.length === 0 ? null : (
        <button className="add-ref" onClick={() => { setAdding(true); }} title={`Add to ${label.toLowerCase()}`}>
          +
        </button>
      )}
    </div>
  );
}

/** Asks why something is no longer wanted, and what replaces it. */
export function DeprecateForm({ subject, onClose }: { subject: Subject; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [replacedBy, setReplacedBy] = useState("");
  const what = subject.kind === "item" ? "this part" : subject.id;
  return (
    <div className="form deprecate-form">
      <div className="form-title">Deprecate {what}</div>
      <p className="hint">
        Nothing in a spec is deleted. It stays as the record of what was promised, and why it no longer is.
      </p>
      <label>
        Why is it no longer wanted?
        <textarea autoFocus rows={2} value={reason} onChange={(e) => { setReason(e.target.value); }} placeholder="What changed, for someone reading this in a year." />
      </label>
      <label>
        Replaced by <span className="hint">(optional; ids or items, separated by commas)</span>
        <input value={replacedBy} onChange={(e) => { setReplacedBy(e.target.value); }} placeholder="#SYN-30, sync/pairing" />
      </label>
      <div className="form-buttons">
        <button
          className="primary"
          disabled={reason.trim() === ""}
          onClick={() => {
            edit({ op: "deprecate", subject, reason, replacedBy: replacedBy.split(",").map((s) => s.trim()).filter((s) => s !== "") });
            onClose();
          }}
        >
          Deprecate
        </button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

export function Banners({ deprecation, waived, subject }: { deprecation?: DeprecationView; waived?: { reason?: string }; subject: Subject }) {
  return (
    <>
      {deprecation === undefined ? null : (
        <div className="banner deprecated-banner">
          <strong>{deprecation.inherited ? "Deprecated with its part" : "Deprecated"}</strong>
          {deprecation.date === undefined ? null : <span className="date"> on {deprecation.date}</span>}: {deprecation.reason}
          {deprecation.replacedBy.length > 0 ? (
            <span className="replaced">
              {" "}Replaced by{" "}
              {deprecation.replacedBy.map((r) => (
                <Chip key={r.text} refView={r} />
              ))}
            </span>
          ) : null}
          {deprecation.inherited ? null : (
            <button
              className="link"
              onClick={() => {
                edit({ op: "restore", subject });
              }}
              title="Take the deprecation away. Only when it is wanted again: its reason says why it was dropped."
            >
              Restore
            </button>
          )}
        </div>
      )}
      {waived === undefined ? null : (
        <div className="banner waived-banner">
          <strong>Waived in this product</strong>: {waived.reason ?? "no reason given"}
        </div>
      )}
    </>
  );
}

export function Problems({ problems }: { problems: readonly string[] }) {
  if (problems.length === 0) return null;
  return (
    <ul className="problems">
      {problems.map((p, i) => (
        <li key={i}>{p}</li>
      ))}
    </ul>
  );
}

export function CitationBadge({ citations, open, onToggle }: { citations: readonly CitationView[]; open: boolean; onToggle: () => void }) {
  if (citations.length === 0) return <span className="badge uncited" title="No code cites it">not cited</span>;
  return (
    <button className={cls("badge cited", open && "open")} onClick={onToggle} title="Where the code cites it">
      {citations.length === 1 ? "1 citation" : `${citations.length} citations`}
    </button>
  );
}

export function CitationList({ citations }: { citations: readonly CitationView[] }) {
  return (
    <ul className="citations">
      {citations.map((c) => (
        <li key={`${c.file}:${c.line}:${c.character}`}>
          <button className="link mono" onClick={() => { send({ type: "openCode", file: c.file, line: c.line, character: c.character }); }}>
            {c.rel}:{c.line + 1}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function IdButton({ id }: { id: string }) {
  return (
    <button className="id" title="Copy the id" onClick={() => { send({ type: "copy", text: id }); }}>
      {id}
    </button>
  );
}

export function JsonButton({ entryId }: { entryId?: string }) {
  return (
    <button className="link" onClick={() => { send({ type: "showJson", entryId }); }} title="Show it in the JSON file, beside this">
      JSON
    </button>
  );
}
