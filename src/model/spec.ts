// A `.spec` folder, read into items, entries and the references between them,
// with what's wrong in it. Plain TypeScript, no VS Code, so it can be tested
// on its own. The rules are those of the spec format and of the checks that
// spec-repo's `npm run check` and the products' spec tests run.
import { join, relative, sep } from "node:path";
import type { Node } from "jsonc-parser/lib/esm/main.js";
import { Lines, type Span } from "./position";
import {
  extent,
  locate,
  parseItemFile,
  type Deprecation,
  type Figure,
  type JsonPath,
  type Requirement,
  type Scalar,
  type Shared,
  type Story,
  type Value,
} from "./schemas";

export interface SpecFile {
  /** Absolute path. */
  readonly path: string;
  readonly text: string;
}

export interface Problem {
  readonly span: Span;
  readonly message: string;
  readonly severity: "error" | "warning";
}

/** What a product must already be like before a shared part is built, with known ways to make it true. */
export interface GroundworkItem {
  /** Its place in the file's list, which edits name it by: it has no id. */
  readonly index: number;
  readonly text: string;
  readonly ways: readonly string[];
  /** The whole item in the file. */
  readonly range: Span;
}

export interface SpecItem {
  /** Its path in `.spec` without `.json`; a folder's `index.json` is the folder; the root is "". */
  readonly id: string;
  readonly file: string;
  readonly title: string;
  readonly summary: string | undefined;
  readonly description: string | undefined;
  readonly order: number | undefined;
  readonly deprecation: Deprecation | undefined;
  readonly shared: Shared | undefined;
  /** The logo's absolute path, when it is there. */
  readonly logo: string | undefined;
  readonly figures: readonly Figure[];
  /** A shared part's groundwork; on any other item it is a problem, and left out here. */
  readonly groundwork: readonly GroundworkItem[];
  /** Whether it is a folder's `index.json`. */
  readonly folder: boolean;
  /** The top-level folder it is in, "" for the root and files at the top. */
  readonly part: string;
  readonly titleSpan: Span;
  parent: SpecItem | undefined;
  readonly children: SpecItem[];
  readonly entries: Entry[];
}

interface EntryBase {
  readonly id: string;
  readonly item: SpecItem;
  /** Where its id is written. */
  readonly span: Span;
  /** The whole entry, braces included. */
  readonly range: Span;
  readonly deprecation: Deprecation | undefined;
}

export type Entry =
  | (EntryBase & { readonly kind: "story"; readonly story: Story })
  | (EntryBase & { readonly kind: "requirement"; readonly requirement: Requirement })
  | (EntryBase & { readonly kind: "value"; readonly value: Value });

export type EntryKind = Entry["kind"];

export type Target =
  | { readonly kind: "item"; readonly item: SpecItem }
  | { readonly kind: "entry"; readonly entry: Entry; readonly version: number | undefined };

export type RefRole = "related" | "replacedBy" | "requirement" | "waived" | "value";

/** A string in the spec that points at an item or an entry. */
export interface Ref {
  readonly text: string;
  readonly span: Span;
  readonly from: SpecItem;
  readonly fromEntry: Entry | undefined;
  readonly role: RefRole;
  readonly target: Target | undefined;
}

/** A value a product sets differently from the part it imported. */
export interface Override {
  readonly value: Scalar;
  readonly dark: string | undefined;
  readonly reason: string | undefined;
  readonly span: Span;
}

/** Something of an imported part that doesn't hold in the product. */
export interface Waiver {
  readonly reason: string | undefined;
  readonly span: Span;
}

export interface Spec {
  readonly dir: string;
  readonly root: SpecItem;
  readonly items: ReadonlyMap<string, SpecItem>;
  readonly entries: ReadonlyMap<string, Entry>;
  readonly refs: readonly Ref[];
  readonly problems: readonly Problem[];
  /** By value id. */
  readonly overrides: ReadonlyMap<string, Override>;
  /** By `#entry-id` or item id. */
  readonly waivers: ReadonlyMap<string, Waiver>;
}

/** "a/b/index.json" → "a/b", "a/c.json" → "a/c", "index.json" → "". */
export function itemIdOf(relPath: string): string {
  const id = relPath.replace(/\.json$/, "");
  return id === "index" ? "" : id.replace(/\/index$/, "");
}

const parentIdOf = (id: string): string => (id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : "");
const partOf = (id: string): string => id.split("/")[0] ?? "";
const slug = (title: string): string =>
  title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const VERSIONED = /^(.*?)(?:@(\d+))?$/;

/** "ID@2" → ["ID", 2]. */
export function splitVersion(ref: string): [string, number | undefined] {
  const m = VERSIONED.exec(ref);
  const version = m?.[2];
  return [m?.[1] ?? ref, version === undefined ? undefined : Number(version)];
}

export function loadSpec(dir: string, files: readonly SpecFile[], exists: (path: string) => boolean): Spec {
  const problems: Problem[] = [];
  const items = new Map<string, SpecItem>();
  const entries = new Map<string, Entry>();

  interface PendingRef {
    readonly text: string;
    readonly span: Span;
    readonly from: SpecItem;
    readonly fromEntry: Entry | undefined;
    readonly role: RefRole;
  }
  const pending: PendingRef[] = [];
  const imports: { at: string; id: string; order: number | undefined; atSpan: Span; idSpan: Span }[] = [];
  const waived: { ref: PendingRef; reason: string | undefined }[] = [];
  const valueSets: { ref: PendingRef; value: Scalar; dark: string | undefined; reason: string | undefined; at: string }[] = [];
  const figureChecks: { item: SpecItem; src: string; span: Span }[] = [];
  const historyChecks: { entry: Entry; requirement: Requirement }[] = [];
  const groundworkChecks: { item: SpecItem; text: string; span: Span }[] = [];

  const sorted = [...files].filter((f) => f.path.endsWith(".json")).sort((a, b) => a.path.localeCompare(b.path));
  for (const file of sorted) {
    const rel = relative(dir, file.path).split(sep).join("/");
    const id = itemIdOf(rel);
    const { doc, issues, tree } = parseItemFile(file.text);
    const lines = new Lines(file.text);
    const span = (path: JsonPath, t: Node | undefined = tree): Span => {
      const at = locate(t, path);
      return lines.span(file.path, at.offset, at.length);
    };
    const whole = (path: JsonPath): Span => {
      const at = extent(tree, path);
      return lines.span(file.path, at.offset, at.length);
    };
    for (const issue of issues) {
      problems.push({
        span: issue.offset === undefined ? span(issue.path) : lines.span(file.path, issue.offset, issue.length ?? 0),
        message: issue.message,
        severity: "error",
      });
    }

    const folder = rel === "index.json" || rel.endsWith("/index.json");
    const sharedPart = doc.shared !== undefined && folder && id !== "" && !id.includes("/");
    const item: SpecItem = {
      id,
      file: file.path,
      title: doc.title ?? (id === "" ? "Spec" : id.split("/").pop() ?? id),
      summary: doc.summary,
      description: doc.description,
      order: doc.order,
      deprecation: doc.deprecation,
      shared: doc.shared,
      logo: doc.shared?.logo !== undefined && exists(join(dir, doc.shared.logo)) ? join(dir, doc.shared.logo) : undefined,
      figures: doc.figures.map((f) => f.value),
      groundwork: sharedPart ? (doc.groundwork ?? []).map((g) => ({ index: g.index, text: g.value.text, ways: g.value.ways, range: whole(["groundwork", g.index]) })) : [],
      folder,
      part: id.includes("/") || folder ? partOf(id) : "",
      titleSpan: span(["title"]),
      parent: undefined,
      children: [],
      entries: [],
    };
    items.set(id, item);

    if (doc.shared !== undefined) {
      if (!sharedPart) {
        problems.push({ span: span(["shared"]), message: "Only a shared part's own index.json, at the top of .spec, has shared.", severity: "error" });
      } else {
        if (doc.shared.logo !== undefined && item.logo === undefined) {
          problems.push({ span: span(["shared", "logo"]), message: `The logo ${doc.shared.logo} isn't there.`, severity: "error" });
        }
        if (slug(item.title) !== id) {
          problems.push({ span: item.titleSpan, message: `A shared part's folder is named after its title, "${item.title}": ${slug(item.title)}.`, severity: "warning" });
        }
      }
    }
    // Groundwork is what the app must be like before a shared part is built, so only a shared part has it.
    if (doc.groundwork !== undefined && !sharedPart) {
      problems.push({ span: span(["groundwork"]), message: "Only a shared part's index.json lists groundwork.", severity: "error" });
    }
    if (sharedPart) {
      for (const { index, value: g } of doc.groundwork ?? []) {
        // A sentence on its own has no "text"; its place is then the sentence.
        groundworkChecks.push({ item, text: g.text, span: span(["groundwork", index, "text"]) });
        g.ways.forEach((way, i) => groundworkChecks.push({ item, text: way, span: span(["groundwork", index, "ways", i]) }));
      }
    }
    for (const f of doc.figures) figureChecks.push({ item, src: f.value.src, span: span(["figures", f.index, "src"]) });

    const refsOf = (from: Entry | undefined, base: JsonPath, related: readonly string[] | undefined, deprecation: Deprecation | undefined): void => {
      (related ?? []).forEach((text, i) => pending.push({ text, span: span([...base, "related", i]), from: item, fromEntry: from, role: "related" }));
      (deprecation?.replacedBy ?? []).forEach((text, i) =>
        pending.push({ text, span: span([...base, "deprecation", "replacedBy", i]), from: item, fromEntry: from, role: "replacedBy" }),
      );
    };
    refsOf(undefined, [], doc.related, doc.deprecation);

    const add = (entry: Entry): void => {
      item.entries.push(entry);
      const other = entries.get(entry.id);
      if (other === undefined) entries.set(entry.id, entry);
      else problems.push({ span: entry.span, message: `${entry.id} is used twice: also in "${other.item.title}".`, severity: "error" });
    };
    for (const { index, value: story } of doc.stories) {
      const entry: Entry = { kind: "story", id: story.id, item, span: span(["stories", index, "id"]), range: whole(["stories", index]), deprecation: story.deprecation, story };
      add(entry);
      (story.requirements ?? []).forEach((text, i) =>
        pending.push({ text, span: span(["stories", index, "requirements", i]), from: item, fromEntry: entry, role: "requirement" }),
      );
      refsOf(entry, ["stories", index], story.related, story.deprecation);
    }
    for (const { index, value: requirement } of doc.requirements) {
      const entry: Entry = {
        kind: "requirement",
        id: requirement.id,
        item,
        span: span(["requirements", index, "id"]),
        range: whole(["requirements", index]),
        deprecation: requirement.deprecation,
        requirement,
      };
      add(entry);
      historyChecks.push({ entry, requirement });
      refsOf(entry, ["requirements", index], requirement.related, requirement.deprecation);
    }
    for (const { index, value } of doc.values) {
      const entry: Entry = { kind: "value", id: value.id, item, span: span(["values", index, "id"]), range: whole(["values", index]), deprecation: value.deprecation, value };
      add(entry);
      refsOf(entry, ["values", index], value.related, value.deprecation);
    }

    if (id !== "" && doc.imports.length > 0) {
      problems.push({ span: span(["imports"]), message: "Only the root item, .spec/index.json, has imports.", severity: "error" });
    }
    if (id === "") {
      for (const { index, value: imp } of doc.imports) {
        imports.push({ at: imp.at, id: imp.id, order: imp.order, atSpan: span(["imports", index, "at"]), idSpan: span(["imports", index, "id"]) });
        (imp.waived ?? []).forEach((w, i) => {
          const ref: PendingRef = { text: w.ref, span: span(["imports", index, "waived", i, "ref"]), from: item, fromEntry: undefined, role: "waived" };
          pending.push(ref);
          waived.push({ ref, reason: w.reason });
        });
        (imp.values ?? []).forEach((v, i) => {
          const ref: PendingRef = { text: v.id, span: span(["imports", index, "values", i, "id"]), from: item, fromEntry: undefined, role: "value" };
          pending.push(ref);
          valueSets.push({ ref, value: v.value, dark: v.dark, reason: v.reason, at: imp.at });
        });
      }
    }
  }

  // The root, also when its index.json is missing, so there is a tree to hang the rest on.
  const rootFile = join(dir, "index.json");
  const root: SpecItem = items.get("") ?? {
    id: "",
    file: rootFile,
    title: "Spec",
    summary: undefined,
    description: undefined,
    order: undefined,
    deprecation: undefined,
    shared: undefined,
    logo: undefined,
    figures: [],
    groundwork: [],
    folder: true,
    part: "",
    titleSpan: { file: rootFile, start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
    parent: undefined,
    children: [],
    entries: [],
  };
  items.set("", root);

  // The tree: each item under the nearest folder that has an index.json.
  for (const item of items.values()) {
    if (item.id === "") continue;
    const folderId = parentIdOf(item.id);
    let parentId = folderId;
    while (parentId !== "" && !items.has(parentId)) parentId = parentIdOf(parentId);
    if (folderId !== parentId) {
      problems.push({ span: item.titleSpan, message: `The folder ${folderId}/ has no index.json.`, severity: "warning" });
    }
    const parent = items.get(parentId) ?? root;
    item.parent = parent;
    parent.children.push(item);
  }

  // Inside a shared part, every id starts with the part's permanent id.
  const sharedOf = (part: string): Shared | undefined => (part === "" ? undefined : items.get(part)?.shared);
  for (const entry of entries.values()) {
    const namespace = sharedOf(entry.item.part)?.id;
    if (namespace !== undefined && !entry.id.startsWith(`${namespace}.`)) {
      problems.push({ span: entry.span, message: `Ids in this part start with "${namespace}.".`, severity: "error" });
    }
  }

  const resolve = (text: string): Target | undefined => {
    const hash = text.indexOf("#");
    if (hash === -1) {
      const item = items.get(text);
      return item === undefined || text === "" ? undefined : { kind: "item", item };
    }
    const itemId = text.slice(0, hash);
    const [id, version] = splitVersion(text.slice(hash + 1));
    const entry = entries.get(id);
    if (entry === undefined || (itemId !== "" && entry.item.id !== itemId)) return undefined;
    return { kind: "entry", entry, version };
  };
  const partOfTarget = (target: Target): string => (target.kind === "item" ? target.item.part : target.entry.item.part);

  const refs: Ref[] = [];
  const resolved = new Map<PendingRef, Ref>();
  for (const p of pending) {
    const target = resolve(p.role === "value" ? `#${p.text}` : p.text);
    const ref: Ref = { ...p, target };
    refs.push(ref);
    resolved.set(p, ref);
    const where = p.fromEntry === undefined ? "" : `${p.fromEntry.id}: `;
    if (target === undefined) {
      problems.push({ span: p.span, message: `${where}"${p.text}" isn't in the spec.`, severity: "error" });
      continue;
    }
    if (p.role === "requirement" && (target.kind !== "entry" || target.entry.kind !== "requirement")) {
      problems.push({ span: p.span, message: `${where}${p.text} isn't a requirement; a story names the requirements that make it true.`, severity: "error" });
    }
    const fromPart = p.from.part;
    if (p.role !== "waived" && p.role !== "value" && sharedOf(fromPart) !== undefined && partOfTarget(target) !== fromPart) {
      problems.push({
        span: p.span,
        message: `${where}"${p.text}" is outside the shared part "${fromPart}". A shared part refers only to itself; a product that copies it may not have the rest.`,
        severity: "error",
      });
    }
  }

  for (const { entry, requirement } of historyChecks) {
    const versions = (requirement.history ?? []).map((h) => h.version).join(",");
    const expected = Array.from({ length: (requirement.version ?? 1) - 1 }, (_, i) => i + 1).join(",");
    if (versions !== expected) {
      problems.push({
        span: entry.span,
        message: `At version ${requirement.version ?? 1}, its history holds versions [${expected}], not [${versions}].`,
        severity: "error",
      });
    }
  }
  // Groundwork says what the app must be like, never which part makes it so: a
  // product may make it true some other way. A part is named by its title, or
  // by its permanent id with a dot, as its ids start.
  const sharedParts = [...items.values()].flatMap((i) => (i.shared === undefined || i.parent !== root || !i.folder ? [] : [{ item: i, id: i.shared.id }]));
  const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const names = sharedParts.map((p) => ({ ...p, name: new RegExp(`\\b(?:${escapeRegExp(p.item.title)}|${escapeRegExp(p.id)}\\.)`) }));
  for (const { item, text, span } of groundworkChecks) {
    for (const other of names) {
      if (other.item === item || !other.name.test(text)) continue;
      problems.push({
        span,
        message: `Groundwork names the shared part "${other.id}". Say what the app must be like instead, so any way of making it true will do.`,
        severity: "error",
      });
    }
  }
  for (const { src, span } of figureChecks) {
    if (!exists(join(dir, src))) problems.push({ span, message: `The figure ${src} isn't there.`, severity: "error" });
  }

  // A product's imports: where each part sits, and what it waives or sets differently.
  const importOrders = new Map<string, number>();
  const importedAt = new Set<string>();
  for (const imp of imports) {
    importedAt.add(imp.at);
    if (imp.order !== undefined) importOrders.set(imp.at, imp.order);
    const part = items.get(imp.at);
    if (part === undefined) {
      problems.push({ span: imp.atSpan, message: `.spec/${imp.at} isn't there; import the part again.`, severity: "error" });
    } else if (part.shared?.id !== imp.id) {
      problems.push({ span: imp.idSpan, message: `.spec/${imp.at} is the part "${part.shared?.id ?? "(not shared)"}", not "${imp.id}".`, severity: "warning" });
    }
  }
  const waivers = new Map<string, Waiver>();
  for (const { ref: p, reason } of waived) {
    const target = resolved.get(p)?.target;
    if (target === undefined) continue;
    if (!importedAt.has(partOfTarget(target))) {
      problems.push({ span: p.span, message: `Only what an imported part says can be waived; ${p.text} is the product's own.`, severity: "error" });
      continue;
    }
    waivers.set(target.kind === "item" ? target.item.id : `#${target.entry.id}`, { reason, span: p.span });
  }
  const overrides = new Map<string, Override>();
  for (const { ref: p, value, dark, reason, at } of valueSets) {
    const target = resolved.get(p)?.target;
    if (target === undefined) continue;
    if (target.kind !== "entry" || target.entry.kind !== "value" || target.entry.item.part !== at) {
      problems.push({ span: p.span, message: `${p.text} isn't a value of the part at ${at}.`, severity: "error" });
      continue;
    }
    overrides.set(target.entry.id, { value, dark, reason, span: p.span });
  }

  // Siblings in order: lowest `order` first (a part's import order in place of its own), the rest by title.
  const orderOf = (item: SpecItem): number | undefined => (item.parent === root ? importOrders.get(item.id) : undefined) ?? item.order;
  const sortTree = (item: SpecItem): void => {
    item.children.sort((a, b) => {
      const oa = orderOf(a);
      const ob = orderOf(b);
      if (oa !== undefined && ob !== undefined && oa !== ob) return oa - ob;
      if (oa !== undefined && ob === undefined) return -1;
      if (oa === undefined && ob !== undefined) return 1;
      return a.title.localeCompare(b.title);
    });
    item.children.forEach(sortTree);
  };
  sortTree(root);

  return { dir, root, items, entries, refs, problems, overrides, waivers };
}

/** Why an entry or item doesn't hold in this product, if it doesn't. */
export function waiverOf(spec: Spec, of: Entry | SpecItem): Waiver | undefined {
  if ("kind" in of) return spec.waivers.get(`#${of.id}`) ?? waiverOf(spec, of.item);
  for (let item: SpecItem | undefined = of; item !== undefined && item.id !== ""; item = item.parent) {
    const waiver = spec.waivers.get(item.id);
    if (waiver !== undefined) return waiver;
  }
  return undefined;
}

/** Its own deprecation, or that of an item it is in. */
export function deprecationOf(of: Entry | SpecItem): Deprecation | undefined {
  if ("kind" in of) return of.deprecation ?? deprecationOf(of.item);
  for (let item: SpecItem | undefined = of; item !== undefined; item = item.parent) {
    if (item.deprecation !== undefined) return item.deprecation;
  }
  return undefined;
}

/** The references in the spec that lead to `target`. */
export function refsTo(spec: Spec, target: Target): Ref[] {
  return spec.refs.filter((ref) => {
    const t = ref.target;
    if (t === undefined || t.kind !== target.kind) return false;
    return t.kind === "item" ? target.kind === "item" && t.item === target.item : target.kind === "entry" && t.entry === target.entry;
  });
}

/** Its titles from the top, the root left out: ["Tandem", "Pairing"]. */
export function breadcrumb(item: SpecItem): string[] {
  const titles: string[] = [];
  for (let at: SpecItem | undefined = item; at !== undefined && at.id !== ""; at = at.parent) titles.unshift(at.title);
  return titles;
}

export function formatValue(value: Scalar, unit?: string): string {
  if (Array.isArray(value)) return value.join(", ");
  return unit === undefined ? String(value) : `${value} ${unit}`;
}
