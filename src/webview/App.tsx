import { useEffect, useState, type ReactNode } from "react";
import { ToPage, type Anchor, type ViewState } from "../editor/protocol";
import { send, ViewContext } from "./bridge";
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

      <Groundwork groundwork={item.groundwork} revealed={revealGroundwork} />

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

/**
 * A shared part's groundwork: what a product must already be like before the
 * part is built, each like a requirement, with the known ways to make it true
 * quieter under it. Only a shared part has it. Read-only here: it has no id
 * and nothing refers to it, so *Open as JSON* is where it is edited.
 */
function Groundwork({ groundwork, revealed }: { groundwork: ViewState["item"]["groundwork"]; revealed: number | undefined }) {
  if (groundwork.length === 0) return null;
  return (
    <section className="groundwork">
      <h2>
        Groundwork
        <span className="count">{groundwork.length}</span>
      </h2>
      <p className="hint lead">What a product must already be like before this part is built.</p>
      {groundwork.map((g, i) => (
        <article key={i} id={`groundwork-${i}`} className={cls("entry", revealed === i && "flash")}>
          <Text className="entry-text" text={g.text} />
          {g.ways.length > 0 ? (
            <div className="ways">
              <div className="ways-label">Known ways</div>
              <ul>
                {g.ways.map((way, j) => (
                  <li key={j}>
                    <Inline text={way} />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </article>
      ))}
    </section>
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
