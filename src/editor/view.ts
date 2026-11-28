// What the spec editor shows for one item file, from the spec model.
import { join } from "node:path";
import * as vscode from "vscode";
import { coverageOf } from "../describe";
import { within } from "../model/position";
import { deprecationOf, formatValue, refsTo, waiverOf, type Entry, type Ref, type Spec, type SpecItem, type Target } from "../model/spec";
import type { FolderState, SpecWorkspace } from "../workspace";
import { commonPrefix, nextId } from "./edits";
import type { DeprecationView, RefOption, RefView, ViewState } from "./protocol";

const short = (text: string, max = 100): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function entryText(entry: Entry): string {
  if (entry.kind === "requirement") return entry.requirement.text;
  if (entry.kind === "story") return `As ${entry.story.as}, I want ${entry.story.want}${entry.story.soThat === undefined ? "" : `, so that ${entry.story.soThat}`}.`;
  return formatValue(entry.value.value, entry.value.unit);
}

function targetView(text: string, target: Target | undefined): RefView {
  if (target === undefined) return { text, label: text.replace(/^#/, ""), broken: true };
  if (target.kind === "item") return { text, label: target.item.title, hint: target.item.summary, file: target.item.file, broken: false };
  const version = target.version === undefined ? "" : `@${target.version}`;
  return { text, label: `${target.entry.id}${version}`, hint: short(entryText(target.entry)), file: target.entry.item.file, entryId: target.entry.id, broken: false };
}

const refView = (ref: Ref): RefView => targetView(ref.text, ref.target);

function incomingView(ref: Ref): RefView {
  const from = ref.fromEntry;
  return {
    text: ref.text,
    label: from?.id ?? ref.from.title,
    hint: from === undefined ? ref.from.summary : short(entryText(from)),
    file: ref.from.file,
    entryId: from?.id,
    broken: false,
  };
}

function deprecationView(spec: Spec, of: Entry | SpecItem): DeprecationView | undefined {
  const deprecation = deprecationOf(of);
  if (deprecation === undefined) return undefined;
  const own = of.deprecation;
  const replacedBy = spec.refs
    .filter((r) => r.role === "replacedBy" && ("kind" in of ? r.fromEntry === of : r.from === of && r.fromEntry === undefined))
    .map(refView);
  return { reason: deprecation.reason, date: deprecation.date, replacedBy, inherited: own === undefined };
}

const isIncoming = (ref: Ref): boolean => ref.role !== "waived" && ref.role !== "value";

function suggestions(spec: Spec, item: SpecItem): ViewState["suggest"] {
  const namespace = item.part === "" ? undefined : spec.items.get(item.part)?.shared?.id;
  const ns = namespace === undefined ? "" : `${namespace}.`;
  const all = [...spec.entries.keys()];
  const own = item.entries.filter((e) => e.kind === "requirement").map((e) => e.id);
  const fromTitle = `${ns}${item.title.replace(/[^A-Za-z]/g, "").slice(0, 3).toUpperCase() || "REQ"}-`;
  const requirementPrefix = commonPrefix(own) ?? fromTitle;
  const stories = [...spec.entries.values()].filter((e) => e.kind === "story" && e.id.startsWith(ns)).map((e) => e.id);
  const storyPrefix = commonPrefix(stories) ?? `${ns}US-`;
  return { requirement: nextId(requirementPrefix, all), story: nextId(storyPrefix, all), value: ns };
}

function options(spec: Spec, item: SpecItem): RefOption[] {
  // A shared part refers only to itself.
  const inPart = item.part !== "" && spec.items.get(item.part)?.shared !== undefined;
  const allowed = (i: SpecItem): boolean => !inPart || i.part === item.part;
  const list: RefOption[] = [];
  for (const i of spec.items.values()) {
    if (i.id === "" || !allowed(i)) continue;
    list.push({ ref: i.id, label: `${i.title}${i.summary === undefined ? "" : ` · ${short(i.summary, 60)}`}`, kind: "item" });
  }
  for (const e of spec.entries.values()) {
    if (!allowed(e.item) || deprecationOf(e) !== undefined) continue;
    list.push({ ref: `#${e.id}`, label: short(entryText(e), 80), kind: e.kind });
  }
  return list;
}

export function buildState(ws: SpecWorkspace, state: FolderState, file: string, webview: vscode.Webview): ViewState | undefined {
  const spec = state.spec;
  const item = [...spec.items.values()].find((i) => i.file === file);
  if (item === undefined) return undefined;
  const coverage = ws.hasCoverage(state);
  const uri = (path: string): string => webview.asWebviewUri(vscode.Uri.file(path)).toString();

  // Problems go to the entry they are in, the rest to the item.
  const problems = spec.problems.filter((p) => p.span.file === file);
  const entryProblems = new Map<Entry, string[]>();
  const itemProblems: ViewState["item"]["problems"] = [];
  for (const p of problems) {
    const entry = item.entries.find((e) => within(e.range, file, p.span.start));
    if (entry === undefined) itemProblems.push({ message: p.message, line: p.span.start.line, error: p.severity === "error" });
    else entryProblems.set(entry, [...(entryProblems.get(entry) ?? []), p.message]);
  }

  const common = (entry: Entry) => {
    const waiver = waiverOf(spec, entry);
    return {
      id: entry.id,
      deprecation: deprecationView(spec, entry),
      waived: waiver === undefined ? undefined : { reason: waiver.reason },
      related: spec.refs.filter((r) => r.fromEntry === entry && r.role === "related").map(refView),
      incoming: refsTo(spec, { kind: "entry", entry, version: undefined }).filter(isIncoming).map(incomingView),
      citations: ws.citationsOf(state, entry.id).map((c) => ({
        file: c.file,
        rel: vscode.workspace.asRelativePath(vscode.Uri.file(c.file), false),
        line: c.line,
        character: c.start,
      })),
      problems: entryProblems.get(entry) ?? [],
    };
  };

  const valueNames: Record<string, string> = {};
  for (const e of spec.entries.values()) {
    if (e.kind !== "value") continue;
    const override = spec.overrides.get(e.id);
    valueNames[e.id] = formatValue(override?.value ?? e.value.value, e.value.unit);
  }

  const itemWaiver = waiverOf(spec, item);
  const counts = (i: SpecItem): string => {
    const n = { story: 0, requirement: 0, value: 0 };
    for (const e of i.entries) if (deprecationOf(e) === undefined) n[e.kind]++;
    const words = [
      n.requirement > 0 ? `${n.requirement} requirement${n.requirement === 1 ? "" : "s"}` : "",
      n.story > 0 ? `${n.story} ${n.story === 1 ? "story" : "stories"}` : "",
      n.value > 0 ? `${n.value} value${n.value === 1 ? "" : "s"}` : "",
      i.children.length > 0 ? `${i.children.length} part${i.children.length === 1 ? "" : "s"}` : "",
    ];
    return words.filter((w) => w !== "").join(" · ");
  };
  const ancestors: SpecItem[] = [];
  for (let at = item.parent; at !== undefined; at = at.parent) ancestors.unshift(at);

  return {
    type: "state",
    file,
    rel: vscode.workspace.asRelativePath(vscode.Uri.file(file), false),
    coverage,
    item: {
      id: item.id,
      title: item.title,
      summary: item.summary,
      description: item.description,
      shared: item.shared?.id,
      logo: item.logo === undefined ? undefined : uri(item.logo),
      deprecation: deprecationView(spec, item),
      waived: itemWaiver === undefined ? undefined : { reason: itemWaiver.reason },
      coverage: coverage ? coverageOf(ws, state, item) : undefined,
      breadcrumb: ancestors.map((a) => ({ title: a.title, file: a.file })),
      figures: item.figures.map((f) => ({ src: uri(join(spec.dir, f.src)), alt: f.alt, caption: f.caption })),
      sharedPart: item.shared !== undefined && item.folder && item.parent === spec.root,
      groundwork: item.groundwork.map((g) => ({ index: g.index, text: g.text, ways: [...g.ways] })),
      related: spec.refs.filter((r) => r.from === item && r.fromEntry === undefined && r.role === "related").map(refView),
      incoming: refsTo(spec, { kind: "item", item }).filter(isIncoming).map(incomingView),
      problems: itemProblems,
    },
    children: item.children.map((child) => ({
      title: child.title,
      summary: child.summary,
      file: child.file,
      logo: child.logo === undefined ? undefined : uri(child.logo),
      coverage: coverage ? coverageOf(ws, state, child) : undefined,
      deprecated: deprecationOf(child) !== undefined,
      waived: waiverOf(spec, child) !== undefined,
      counts: counts(child),
    })),
    stories: item.entries.flatMap((e) =>
      e.kind === "story"
        ? [
            {
              ...common(e),
              kind: "story" as const,
              as: e.story.as,
              want: e.story.want,
              soThat: e.story.soThat,
              requirements: spec.refs.filter((r) => r.fromEntry === e && r.role === "requirement").map(refView),
            },
          ]
        : [],
    ),
    requirements: item.entries.flatMap((e) =>
      e.kind === "requirement"
        ? [
            {
              ...common(e),
              kind: "requirement" as const,
              text: e.requirement.text,
              level: e.requirement.level ?? "must",
              version: e.requirement.version ?? 1,
              history: (e.requirement.history ?? []).map((h) => ({ version: h.version, text: h.text, level: h.level, reason: h.reason, date: h.date })),
            },
          ]
        : [],
    ),
    values: item.entries.flatMap((e) => {
      if (e.kind !== "value") return [];
      const v = e.value;
      const override = spec.overrides.get(v.id);
      return [
        {
          ...common(e),
          kind: "value" as const,
          type: v.type,
          value: v.value,
          display: formatValue(v.value, v.unit),
          unit: v.unit,
          dark: v.dark,
          description: v.description,
          override: override === undefined ? undefined : { display: formatValue(override.value, v.unit), reason: override.reason },
          history: (v.history ?? []).map((h) => ({ display: formatValue(h.value, v.unit), reason: h.reason, date: h.date })),
        },
      ];
    }),
    suggest: suggestions(spec, item),
    options: options(spec, item),
    valueNames,
  };
}
