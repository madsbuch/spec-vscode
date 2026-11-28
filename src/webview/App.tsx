import { useEffect, useState, type ReactNode } from "react";
import { ToPage, type Anchor, type ViewState } from "../editor/protocol";
import { edit, send, useForm, ViewContext } from "./bridge";
import { AddEntry, RequirementCard, StoryCard, ValueCard } from "./entries";
import { Banners, cls, DeprecateForm, Inline, InlineEdit, JsonButton, RefRow, Text } from "./parts";

export function App() {
  const [view, setView] = useState<ViewState>();
  const [missing, setMissing] = useState<string>();
  const [error, setError] = useState<string>();
  const [reveal, setReveal] = useState<Anchor>();

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>): void => {
      const parsed = ToPage.safeParse(event.data);
      if (!parsed.success) return;
      const message = parsed.data;
      if (message.type === "state") {
        setView(message);
        setMissing(undefined);
      } else if (message.type === "error") setError(message.message);
      else if (message.type === "missing") setMissing(message.message);
      else setReveal(message.at);
    };
    window.addEventListener("message", onMessage);
    send({ type: "ready" });
    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, []);

  // Scroll to an entry or groundwork item the extension asked for, once it is on the page.
  useEffect(() => {
    if (reveal === undefined) return;
    const element = document.getElementById(anchorId(reveal));
    if (element === null) return;
    element.scrollIntoView({ block: "center" });
    const timer = setTimeout(() => {
      setReveal(undefined);
    }, 1800);
    return () => {
      clearTimeout(timer);
    };
  }, [reveal, view]);

  useEffect(() => {
    if (error === undefined) return;
    const timer = setTimeout(() => {
      setError(undefined);
    }, 8000);
    return () => {
      clearTimeout(timer);
    };
  }, [error]);

  if (missing !== undefined) return <main className="page"><p className="hint">{missing}</p></main>;
  if (view === undefined) return <main className="page"><p className="hint">Reading the spec…</p></main>;
  return (
    <ViewContext.Provider value={view}>
      {error === undefined ? null : (
        <div className="toast" role="alert" onClick={() => { setError(undefined); }}>
          {error}
        </div>
      )}
      <Page view={view} reveal={reveal?.kind === "entry" ? reveal.id : undefined} revealGroundwork={reveal?.kind === "groundwork" ? reveal.index : undefined} />
    </ViewContext.Provider>
  );
}

const anchorId = (at: Anchor): string => (at.kind === "entry" ? `entry-${at.id}` : `groundwork-${at.index}`);

function Page({ view, reveal, revealGroundwork }: { view: ViewState; reveal: string | undefined; revealGroundwork: number | undefined }) {
  const { item } = view;
  const [deprecating, setDeprecating] = useState(false);
  const itemDeprecated = item.deprecation !== undefined;
  const subject = { kind: "item" } as const;
  return (
    <main className={cls("page", itemDeprecated && "item-deprecated")}>
      <nav className="crumbs">
        {item.breadcrumb.map((c) => (
          <span key={c.file}>
            <button className="link" onClick={() => { send({ type: "open", file: c.file }); }}>
              {c.title}
            </button>
            <span className="sep">›</span>
          </span>
        ))}
        <span className="here">{item.title}</span>
        <span className="spacer" />
        {itemDeprecated || item.id === "" ? null : (
          <button className="link" onClick={() => { setDeprecating(true); }}>
            Deprecate part
          </button>
        )}
        <JsonButton />
      </nav>

      <header className="item-head">
        {item.logo === undefined ? null : <img className="logo" src={item.logo} alt="" />}
        <div className="item-titles">
          <InlineEdit value={item.title} formKey={item.title} placeholder="Title" onSave={(value) => ({ op: "setItemText", field: "title", value })} className="title-edit">
            <h1>{item.title}</h1>
          </InlineEdit>
          <InlineEdit value={item.summary ?? ""} formKey={item.summary ?? ""} placeholder="Summary: one line" onSave={(value) => ({ op: "setItemText", field: "summary", value })} className="summary-edit">
            {item.summary === undefined ? <span className="placeholder">A one-line summary</span> : <p className="summary">{item.summary}</p>}
          </InlineEdit>
          <div className="badges">
            {item.shared === undefined ? null : <span className="badge" title="The permanent id of this shared part">shared · {item.shared}</span>}
            {item.coverage === undefined || item.coverage.total === 0 ? null : (
              <span className="badge" title="Requirements here and below that the code cites">
                {item.coverage.cited} of {item.coverage.total} cited
              </span>
            )}
            <span className="file mono">{view.rel}</span>
          </div>
        </div>
      </header>

      {deprecating ? <DeprecateForm subject={subject} onClose={() => { setDeprecating(false); }} /> : null}
      <Banners deprecation={item.deprecation} waived={item.waived} subject={subject} />
      {item.problems.length > 0 ? (
        <ul className="problems item-problems">
          {item.problems.map((p, i) => (
            <li key={i} className={p.error ? "error" : "warning"}>
              {p.message} <span className="hint">line {p.line + 1}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <InlineEdit
        value={item.description ?? ""}
        formKey={item.description ?? ""}
        multiline
        placeholder="Description: what this part is and why it exists"
        onSave={(value) => ({ op: "setItemText", field: "description", value })}
        className="description-edit"
      >
        {item.description === undefined ? <span className="placeholder">What this part is, and why it exists</span> : <Text className="description" text={item.description} />}
      </InlineEdit>

      <Groundwork groundwork={item.groundwork} editable={item.sharedPart && !itemDeprecated} revealed={revealGroundwork} />

      <Section title="User stories" entries={view.stories} reveal={reveal} add={itemDeprecated ? null : <AddEntry kind="story" count={view.stories.length} />}>
        {(s) => <StoryCard key={s.id} s={s} revealed={reveal === s.id} />}
      </Section>

      <Section
        title="Requirements"
        entries={view.requirements}
        reveal={reveal}
        note={coverageNote(view)}
        add={itemDeprecated ? null : <AddEntry kind="requirement" count={view.requirements.length} />}
      >
        {(r) => <RequirementCard key={r.id} r={r} revealed={reveal === r.id} />}
      </Section>

      <Section title="Values" entries={view.values} reveal={reveal} add={itemDeprecated ? null : <AddEntry kind="value" count={view.values.length} />}>
        {(v) => <ValueCard key={v.id} v={v} revealed={reveal === v.id} />}
      </Section>

      {item.figures.length > 0 ? (
        <section>
          <h2>Figures</h2>
          {item.figures.map((f) => (
            <figure key={f.src}>
              <img src={f.src} alt={f.alt ?? ""} />
              {f.caption === undefined ? null : <figcaption>{f.caption}</figcaption>}
            </figure>
          ))}
        </section>
      ) : null}

      <section className="links">
        <RefRow label="Related" refs={item.related} subject={itemDeprecated ? undefined : subject} />
        <RefRow label="Referred to by" refs={item.incoming} />
      </section>

      {view.children.length > 0 ? (
        <section>
          <h2>Parts</h2>
          <div className="children">
            {view.children.map((c) => (
              <button key={c.file} className={cls("child", c.deprecated && "deprecated", c.waived && "waived")} onClick={() => { send({ type: "open", file: c.file }); }}>
                <span className="child-title">
                  {c.logo === undefined ? null : <img className="child-logo" src={c.logo} alt="" />}
                  {c.title}
                  {c.deprecated ? <span className="badge">deprecated</span> : c.waived ? <span className="badge">waived</span> : null}
                </span>
                {c.summary === undefined ? null : <span className="child-summary">{c.summary}</span>}
                <span className="child-counts">
                  {c.counts}
                  {c.coverage === undefined || c.coverage.total === 0 ? null : ` · ${c.coverage.cited} of ${c.coverage.total} cited`}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </main>
  );
}

type GroundworkView = ViewState["item"]["groundwork"][number];

/**
 * A shared part's groundwork: what a product must already be like before the
 * part is built, each like a requirement, with the known ways to make it true
 * quieter under it. Only a shared part has it. It has no id and no history,
 * and nothing cites it, so it is edited plainly: no reason asked, and removing
 * one deletes it.
 */
function Groundwork({ groundwork, editable, revealed }: { groundwork: readonly GroundworkView[]; editable: boolean; revealed: number | undefined }) {
  if (groundwork.length === 0 && !editable) return null;
  return (
    <section className="groundwork">
      <h2>
        Groundwork
        {groundwork.length > 0 ? <span className="count">{groundwork.length}</span> : null}
      </h2>
      <p className="hint lead">What a product must already be like before this part is built.</p>
      {groundwork.map((g, i) => (
        <GroundworkCard key={`${g.index}|${g.text}`} g={g} position={i} editable={editable} revealed={revealed === i} />
      ))}
      {editable ? <AddGroundwork count={groundwork.length} /> : null}
    </section>
  );
}

function GroundworkCard({ g, position, editable, revealed }: { g: GroundworkView; position: number; editable: boolean; revealed: boolean }) {
  const [addingWay, setAddingWay] = useState(false);
  const at = { index: g.index, was: g.text };
  const text = <Text className="entry-text" text={g.text} />;
  return (
    <article id={`groundwork-${position}`} className={cls("entry groundwork-item", revealed && "flash")}>
      {editable ? (
        <InlineEdit value={g.text} formKey={g.text} multiline placeholder="What the app must already be like" onSave={(value) => ({ op: "setGroundwork", ...at, text: value })}>
          {text}
        </InlineEdit>
      ) : (
        text
      )}
      {g.ways.length > 0 || addingWay ? (
        <div className="ways">
          <div className="ways-label">Known ways</div>
          <ul>
            {g.ways.map((way, j) => (
              <li key={`${j}|${way}`}>
                {editable ? (
                  <InlineEdit value={way} formKey={way} placeholder="A known way to make it true" onSave={(value) => ({ op: "setGroundworkWay", ...at, way: j, wayWas: way, text: value })}>
                    <Inline text={way} />
                    <button className="way-remove" title="Remove this way" onClick={() => { edit({ op: "removeGroundworkWay", ...at, way: j, wayWas: way }); }}>
                      ×
                    </button>
                  </InlineEdit>
                ) : (
                  <Inline text={way} />
                )}
              </li>
            ))}
            {addingWay ? (
              <li>
                <InlineEdit
                  value=""
                  formKey={String(g.ways.length)}
                  initialOpen
                  onClose={() => { setAddingWay(false); }}
                  placeholder="A known way to make it true"
                  onSave={(way) => ({ op: "addGroundworkWay", ...at, way })}
                >
                  {null}
                </InlineEdit>
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
      {editable ? (
        <div className="actions groundwork-actions">
          {addingWay ? null : (
            <button className="link" onClick={() => { setAddingWay(true); }}>
              Add a known way
            </button>
          )}
          <button className="link" title="Delete it from the groundwork. Nothing cites groundwork, so it isn't deprecated; Undo brings it back." onClick={() => { edit({ op: "removeGroundwork", ...at }); }}>
            Remove
          </button>
        </div>
      ) : null}
    </article>
  );
}

/** "+ Add groundwork", and the form behind it. */
function AddGroundwork({ count }: { count: number }) {
  const form = useForm(String(count));
  const [text, setText] = useState("");
  if (!form.open) {
    return (
      <button
        className="add-entry"
        onClick={() => {
          setText("");
          form.setOpen(true);
        }}
      >
        + Add groundwork
      </button>
    );
  }
  const submit = (): void => {
    form.submit({ op: "addGroundwork", text });
  };
  return (
    <div className="form add-form">
      <textarea
        autoFocus
        rows={2}
        value={text}
        placeholder="What the app must already be like, e.g. “The app keeps its data in one SQLite database per device.”"
        onChange={(e) => { setText(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
          else if (e.key === "Escape") form.setOpen(false);
        }}
      />
      <p className="hint">Say what the app must be like, not which part makes it so: any way of making it true will do. Known ways can be added to it after.</p>
      <div className="form-buttons">
        <button className="primary" onClick={submit}>
          Add
        </button>
        <button onClick={() => { form.setOpen(false); }}>Cancel</button>
      </div>
    </div>
  );
}

function coverageNote(view: ViewState): string | undefined {
  if (!view.coverage) return undefined;
  const live = view.requirements.filter((r) => r.deprecation === undefined && r.waived === undefined);
  if (live.length === 0) return undefined;
  return `${live.filter((r) => r.citations.length > 0).length} of ${live.length} cited`;
}

/** A list of entries, with the ones deprecated on their own folded away. */
function Section<T extends { id: string; deprecation?: { inherited: boolean } }>({
  title,
  entries,
  reveal,
  note,
  add,
  children,
}: {
  title: string;
  entries: readonly T[];
  reveal: string | undefined;
  note?: string;
  add: ReactNode;
  children: (entry: T) => ReactNode;
}) {
  const live = entries.filter((e) => e.deprecation === undefined || e.deprecation.inherited);
  const dropped = entries.filter((e) => e.deprecation !== undefined && !e.deprecation.inherited);
  const [showDropped, setShowDropped] = useState(false);
  const open = showDropped || dropped.some((e) => e.id === reveal);
  if (entries.length === 0 && add === null) return null;
  return (
    <section>
      <h2>
        {title}
        {live.length > 0 ? <span className="count">{live.length}</span> : null}
        {note === undefined ? null : <span className="note">{note}</span>}
      </h2>
      {live.map(children)}
      {add}
      {dropped.length > 0 ? (
        <div className="dropped">
          <button className="link" onClick={() => { setShowDropped(!open); }}>
            {open ? "Hide" : "Show"} {dropped.length} deprecated
          </button>
          {open ? dropped.map(children) : null}
        </div>
      ) : null}
    </section>
  );
}
