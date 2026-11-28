// What an entry or item says, as Markdown for hovers and tooltips.
import * as vscode from "vscode";
import type { Citation } from "./model/citations";
import type { Span } from "./model/position";
import type { Deprecation } from "./model/schemas";
import { breadcrumb, deprecationOf, formatValue, refsTo, waiverOf, type Entry, type GroundworkItem, type Ref, type SpecItem } from "./model/spec";
import type { FolderState, SpecWorkspace } from "./workspace";

export const toRange = (span: Span): vscode.Range =>
  new vscode.Range(span.start.line, span.start.character, span.end.line, span.end.character);

export const toLocation = (span: Span): vscode.Location => new vscode.Location(vscode.Uri.file(span.file), toRange(span));

export const citationLocation = (c: Citation): vscode.Location =>
  new vscode.Location(vscode.Uri.file(c.file), new vscode.Range(c.line, c.start, c.line, c.end));

/** Arguments for `vscode.open` that show `span`. */
export const openArgs = (span: Span): unknown[] => [vscode.Uri.file(span.file), { selection: toRange(span) }];

const link = (file: string, line: number, character: number): string =>
  vscode.Uri.file(file).with({ fragment: `L${line + 1},${character + 1}` }).toString();
/** A link that opens the spec editor at an item, or at an entry in it. */
const revealLink = (file: string, entryId?: string): string =>
  `command:specExplorer.reveal?${encodeURIComponent(JSON.stringify(entryId === undefined ? [file] : [file, entryId]))}`;

const targetLink = (ref: Ref): string | undefined => {
  const t = ref.target;
  if (t === undefined) return undefined;
  return t.kind === "item" ? revealLink(t.item.file) : revealLink(t.entry.item.file, t.entry.id);
};

const trusted = (): vscode.MarkdownString => {
  const md = new vscode.MarkdownString(undefined, true);
  md.isTrusted = { enabledCommands: ["specExplorer.reveal"] };
  return md;
};
const escape = (text: string): string => text.replace(/[[\]*_`\\]/g, (c) => `\\${c}`);
const short = (text: string, max = 90): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const MAX_CITATIONS = 8;

function appendDeprecation(md: vscode.MarkdownString, deprecation: Deprecation | undefined): void {
  if (deprecation === undefined) return;
  const date = deprecation.date === undefined ? "" : ` (${deprecation.date})`;
  md.appendMarkdown(`\n\n$(circle-slash) **Deprecated${date}:** ${deprecation.reason}`);
  if ((deprecation.replacedBy ?? []).length > 0) md.appendMarkdown(` Replaced by ${(deprecation.replacedBy ?? []).map((r) => `\`${r}\``).join(", ")}.`);
}

function refLinks(refs: readonly Ref[], label: (ref: Ref) => string, to: (ref: Ref) => string | undefined): string {
  return refs
    .map((ref) => {
      const href = to(ref);
      return href === undefined ? `~~${escape(label(ref))}~~` : `[${escape(label(ref))}](${href})`;
    })
    .join(" · ");
}

function citationLinks(state: FolderState, citations: readonly Citation[]): string {
  const shown = citations.slice(0, MAX_CITATIONS).map((c) => {
    const rel = vscode.workspace.asRelativePath(vscode.Uri.file(c.file), false);
    return `[${escape(rel)}:${c.line + 1}](${link(c.file, c.line, c.start)})`;
  });
  const more = citations.length > MAX_CITATIONS ? ` and ${citations.length - MAX_CITATIONS} more` : "";
  return `${shown.join(" · ")}${more}`;
}

const swatch = (hex: string): string => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12" rx="2" fill="${hex}" stroke="#8888"/></svg>`;
  return `![](data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")})`;
};

export function describeEntry(ws: SpecWorkspace, state: FolderState, entry: Entry): vscode.MarkdownString {
  const md = trusted();
  const spec = state.spec;
  const head = [`**${escape(entry.id)}**`];
  if (entry.kind === "requirement") {
    head.push(`requirement, ${entry.requirement.level ?? "must"}`);
    if ((entry.requirement.version ?? 1) > 1) head.push(`version ${entry.requirement.version ?? 1}`);
  } else if (entry.kind === "story") {
    head.push("user story");
  } else {
    head.push(`${entry.value.type} value`);
  }
  md.appendMarkdown(`${head.join(" · ")}  \n`);
  md.appendMarkdown(`$(book) [${escape(breadcrumb(entry.item).join(" › ") || entry.item.title)}](${revealLink(entry.item.file)})\n\n`);

  if (entry.kind === "requirement") {
    md.appendMarkdown(entry.requirement.text);
  } else if (entry.kind === "story") {
    const { as, want, soThat } = entry.story;
    md.appendMarkdown(`As ${as}, I want ${want}${soThat === undefined ? "" : `, so that ${soThat}`}.`);
    const reqs = spec.refs.filter((r) => r.fromEntry === entry && r.role === "requirement");
    if (reqs.length > 0) {
      md.appendMarkdown("\n\n");
      for (const ref of reqs) {
        const target = ref.target;
        const text = target?.kind === "entry" && target.entry.kind === "requirement" ? ` ${short(target.entry.requirement.text)}` : "";
        md.appendMarkdown(`- [${escape(ref.text.replace(/^#/, ""))}](${targetLink(ref) ?? revealLink(ref.from.file, ref.fromEntry?.id)})${text}\n`);
      }
    }
  } else {
    const v = entry.value;
    const color = v.type === "color" && typeof v.value === "string" ? `${swatch(v.value)} ` : "";
    md.appendMarkdown(`${color}\`${formatValue(v.value, v.unit)}\``);
    if (v.dark !== undefined) md.appendMarkdown(`, dark ${v.type === "color" ? `${swatch(v.dark)} ` : ""}\`${v.dark}\``);
    const override = spec.overrides.get(v.id);
    if (override !== undefined) {
      md.appendMarkdown(`\n\n$(settings) **In this product:** \`${formatValue(override.value, v.unit)}\``);
      if (override.reason !== undefined) md.appendMarkdown(`. ${override.reason}`);
    }
    if (v.description !== undefined) md.appendMarkdown(`\n\n${v.description}`);
  }

  appendDeprecation(md, deprecationOf(entry));
  const waiver = waiverOf(spec, entry);
  if (waiver !== undefined) md.appendMarkdown(`\n\n$(eye-closed) **Waived in this product:** ${waiver.reason ?? "no reason given"} ([where](${revealLink(waiver.span.file)}))`);

  const related = spec.refs.filter((r) => r.fromEntry === entry && r.role === "related");
  const incoming = refsTo(spec, { kind: "entry", entry, version: undefined }).filter((r) => r.role !== "waived" && r.role !== "value");
  if (related.length > 0 || incoming.length > 0) md.appendMarkdown("\n\n---\n");
  if (related.length > 0) md.appendMarkdown(`\n\n**Related:** ${refLinks(related, (r) => r.text, targetLink)}`);
  if (incoming.length > 0) md.appendMarkdown(`\n\n**Referred to by:** ${refLinks(incoming, (r) => r.fromEntry?.id ?? r.from.title, (r) => revealLink(r.from.file, r.fromEntry?.id))}`);

  const citations = ws.citationsOf(state, entry.id);
  if (citations.length > 0) {
    md.appendMarkdown(`\n\n**Cited ${citations.length === 1 ? "once" : `${citations.length} times`}:** ${citationLinks(state, citations)}`);
  } else if (entry.kind === "requirement" && ws.hasCoverage(state) && waiver === undefined) {
    md.appendMarkdown("\n\n$(circle-large-outline) Not cited in the code.");
  }

  if (entry.kind === "requirement" && (entry.requirement.history ?? []).length > 0) {
    md.appendMarkdown("\n\n**Earlier versions:**\n");
    for (const h of entry.requirement.history ?? []) {
      const date = h.date === undefined ? "" : `, until ${h.date}`;
      md.appendMarkdown(`\n- *v${h.version}${date}:* ${h.text}${h.reason === undefined ? "" : ` (${h.reason})`}`);
    }
  }
  return md;
}

/** A groundwork item, with the known ways to make it true. */
export function describeGroundwork(g: GroundworkItem): vscode.MarkdownString {
  const md = trusted();
  md.appendMarkdown(`**Groundwork**  \n${g.text}`);
  if (g.ways.length > 0) {
    md.appendMarkdown("\n\n**Known ways:**\n");
    for (const way of g.ways) md.appendMarkdown(`\n- ${way}`);
  }
  return md;
}

/** Requirements in an item and below, and how many of them the code cites. Deprecated and waived ones don't count. */
export function coverageOf(ws: SpecWorkspace, state: FolderState, item: SpecItem): { cited: number; total: number } {
  let cited = 0;
  let total = 0;
  const visit = (at: SpecItem): void => {
    for (const entry of at.entries) {
      if (entry.kind !== "requirement" || deprecationOf(entry) !== undefined || waiverOf(state.spec, entry) !== undefined) continue;
      total++;
      if (ws.citationsOf(state, entry.id).length > 0) cited++;
    }
    at.children.forEach(visit);
  };
  visit(item);
  return { cited, total };
}

export function describeItem(ws: SpecWorkspace, state: FolderState, item: SpecItem): vscode.MarkdownString {
  const md = trusted();
  md.appendMarkdown(`**${escape(item.title)}**`);
  if (item.shared !== undefined) md.appendMarkdown(` · shared part \`${item.shared.id}\``);
  const crumbs = breadcrumb(item).slice(0, -1);
  if (crumbs.length > 0) md.appendMarkdown(`  \nin ${escape(crumbs.join(" › "))}`);
  if (item.summary !== undefined) md.appendMarkdown(`\n\n*${item.summary}*`);
  if (item.description !== undefined) md.appendMarkdown(`\n\n${item.description}`);
  appendDeprecation(md, deprecationOf(item));
  const waiver = waiverOf(state.spec, item);
  if (waiver !== undefined) md.appendMarkdown(`\n\n$(eye-closed) **Waived in this product:** ${waiver.reason ?? "no reason given"}`);
  const counts = { story: 0, requirement: 0, value: 0 };
  for (const entry of item.entries) counts[entry.kind]++;
  const parts = [
    counts.story > 0 ? `${counts.story} ${counts.story === 1 ? "story" : "stories"}` : "",
    counts.requirement > 0 ? `${counts.requirement} requirement${counts.requirement === 1 ? "" : "s"}` : "",
    counts.value > 0 ? `${counts.value} value${counts.value === 1 ? "" : "s"}` : "",
  ].filter((p) => p !== "");
  if (parts.length > 0) md.appendMarkdown(`\n\n${parts.join(", ")}`);
  if (ws.hasCoverage(state)) {
    const { cited, total } = coverageOf(ws, state, item);
    if (total > 0) md.appendMarkdown(`\n\nThe code cites ${cited} of ${total} requirements here and below.`);
  }
  const rel = vscode.workspace.asRelativePath(vscode.Uri.file(item.file), false);
  md.appendMarkdown(`\n\n[${escape(rel)}](${revealLink(item.file)})`);
  return md;
}
