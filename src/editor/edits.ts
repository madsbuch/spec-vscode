// Edits to an item file, as the spec format wants them made: a change of
// meaning is a new version with its reason, a changed value keeps what it was,
// nothing is deleted but deprecated, and no id is used twice. Groundwork is the
// exception: it has no id and nothing cites it, so it is edited and removed
// plainly. Each takes the file's text and gives the new text, keeping the rest
// of it as it was.
import { applyEdits, modify, type JSONPath } from "jsonc-parser/lib/esm/main.js";
import { parseItemFile, type Groundwork, type ItemDoc } from "../model/schemas";
import { ValueType, type Op, type Scalar, type Subject } from "./protocol";

export interface EditContext {
  /** Today, as YYYY-MM-DD. */
  readonly today: string;
  /** Every id in the spec, deprecated ones included. */
  readonly ids: ReadonlySet<string>;
}

export type EditResult = { readonly text: string } | { readonly error: string };

// Where a key goes among the others, in the order the format's examples use.
const KEY_ORDER: Record<string, readonly string[]> = {
  item: ["$schema", "title", "summary", "shared", "order", "deprecation", "description", "groundwork", "stories", "requirements", "values", "figures", "related", "imports"],
  stories: ["id", "as", "want", "soThat", "requirements", "related", "deprecation"],
  requirements: ["id", "text", "level", "version", "history", "related", "deprecation"],
  values: ["id", "type", "value", "unit", "dark", "description", "related", "history", "deprecation"],
  groundwork: ["text", "ways"],
};

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const VALUE_FORMS: Record<ValueType, { test: (v: Scalar) => boolean; says: string }> = {
  color: { test: (v) => typeof v === "string" && /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v), says: "a color is hex: #0969da, or #0969da80" },
  dimension: { test: (v) => typeof v === "string" && /^-?\d+(?:\.\d+)?(?:px|rem|em|%|pt|dp|vw|vh)$/.test(v), says: "a dimension is a number and a unit: 16px, 1.5rem, 50%" },
  duration: { test: (v) => typeof v === "string" && /^\d+(?:\.\d+)?(?:ms|s|min|h|d)$/.test(v), says: "a duration is a number and a unit: 250ms, 30s, 10min, 14d" },
  number: { test: (v) => typeof v === "number" && Number.isFinite(v), says: "a number is a number" },
  text: { test: (v) => typeof v === "string", says: "text is wording" },
  font: { test: (v) => typeof v === "string" && v.trim() !== "", says: "a font is a family or a stack of them" },
  list: { test: (v) => Array.isArray(v) && v.length > 0 && v.every((s) => s.trim() !== ""), says: "a list is one or more names" },
};

export function checkValue(type: string, value: Scalar): string | undefined {
  const known = ValueType.safeParse(type);
  if (!known.success) return `There is no value type "${type}".`;
  const form = VALUE_FORMS[known.data];
  return form.test(value) ? undefined : `That isn't a ${type}: ${form.says}.`;
}

function indentOf(text: string): number {
  const m = /\n( +)"/.exec(text);
  return m?.[1]?.length ?? 2;
}

/** Sets (or, with `undefined`, removes) what is at `path`, putting a new key where the format's order has it. */
function set(text: string, path: JSONPath, value: unknown, isArrayInsertion = false): string {
  const key = path[path.length - 1];
  const container = path.length <= 1 ? "item" : String(path[path.length - 3] ?? "item");
  const order = KEY_ORDER[container] ?? [];
  const rank = typeof key === "string" ? order.indexOf(key) : -1;
  const edits = modify(text, path, value, {
    formattingOptions: { insertSpaces: true, tabSize: indentOf(text), eol: text.includes("\r\n") ? "\r\n" : "\n" },
    isArrayInsertion,
    getInsertionIndex: (properties) => {
      if (rank < 0) return properties.length;
      let at = 0;
      properties.forEach((p, i) => {
        const r = order.indexOf(p);
        if (r >= 0 && r < rank) at = i + 1;
      });
      return at;
    },
  });
  return applyEdits(text, edits);
}

type ListKey = "stories" | "requirements" | "values";
const LIST: Record<Subject["kind"], ListKey | undefined> = { item: undefined, story: "stories", requirement: "requirements", value: "values" };

/** Where a subject is in the file: its path, and what it says. */
function find(doc: ItemDoc, subject: Subject): { path: JSONPath; deprecated: boolean } | undefined {
  if (subject.kind === "item") return { path: [], deprecated: doc.deprecation !== undefined };
  const key = LIST[subject.kind];
  if (key === undefined) return undefined;
  const found = doc[key].find((e) => e.value.id === subject.id);
  return found === undefined ? undefined : { path: [key, found.index], deprecated: found.value.deprecation !== undefined };
}

const notFound = (subject: Subject): EditResult => ({
  error: subject.kind === "item" ? "The item isn't readable." : `${subject.id} isn't in this file any more.`,
});

function checkNewId(id: string, ctx: EditContext, doc: ItemDoc): string | undefined {
  if (!ID.test(id)) return `"${id}" can't be an id: letters, digits, dots and dashes, starting with a letter or digit.`;
  const here = [...doc.stories, ...doc.requirements, ...doc.values].some((e) => e.value.id === id);
  if (here || ctx.ids.has(id)) return `${id} is already used. An id is never used twice, also not a deprecated one's.`;
  return undefined;
}

/** Appends an entry to a list, creating the list where the format puts it. */
function append(text: string, key: ListKey | "groundwork", entry: unknown): string {
  const count = countRaw(text, key);
  if (count === undefined) return set(text, [key], [entry]);
  return set(text, [key, count], entry, true);
}

/** How many entries a list has in the text, also ones that don't fit; undefined when there's no list. */
function countRaw(text: string, key: ListKey | "groundwork"): number | undefined {
  const tree = parseItemFile(text).tree;
  const list = tree?.children?.find((p) => p.children?.[0]?.value === key)?.children?.[1];
  return list?.type === "array" ? (list.children?.length ?? 0) : undefined;
}

const trimmed = (s: string): string => s.trim();

/** A groundwork item as the smallest JSON: a sentence on its own, or with its known ways. */
const groundworkJson = (text: string, ways: readonly string[]): unknown => (ways.length === 0 ? text : { text, ways });

/** The groundwork item at `index` in the file, if it still says `was` there. */
function groundworkAt(doc: ItemDoc, index: number, was: string): Groundwork | undefined {
  const found = doc.groundwork?.find((g) => g.index === index);
  return found === undefined || found.value.text !== was ? undefined : found.value;
}

const groundworkMoved: EditResult = { error: "That groundwork has changed in the file since the page showed it. Look again, and edit it there." };

export function applyOp(text: string, op: Op, ctx: EditContext): EditResult {
  const { doc, issues } = parseItemFile(text);
  if (issues.some((i) => i.offset !== undefined)) return { error: "The file isn't valid JSON right now. Fix it as JSON first." };

  switch (op.op) {
    case "setItemText": {
      const value = op.field === "description" ? op.value.replace(/\s+$/, "") : trimmed(op.value);
      if (op.field === "title" && value === "") return { error: "An item has a title." };
      return { text: set(text, [op.field], value === "" ? undefined : value) };
    }

    case "setRequirement": {
      const found = doc.requirements.find((e) => e.value.id === op.id);
      if (found === undefined) return notFound({ kind: "requirement", id: op.id });
      const r = found.value;
      const base: JSONPath = ["requirements", found.index];
      if (r.deprecation !== undefined) return { error: `${op.id} is deprecated: its text and level stay as they were, as the record of what was promised.` };
      const newText = trimmed(op.text);
      if (newText === "") return { error: "A requirement says something." };
      const level = r.level ?? "must";
      const reason = op.reason === undefined ? "" : trimmed(op.reason);
      if (newText === r.text && op.level === level) return { text };
      if (reason === "") {
        if (op.level !== level) return { error: "A change of level changes what is promised: say why, and it becomes a new version." };
        return { text: set(text, [...base, "text"], newText) };
      }
      const version = r.version ?? 1;
      const earlier = {
        version,
        text: r.text,
        ...(level === "must" ? {} : { level }),
        reason,
        date: ctx.today,
      };
      let next = set(text, [...base, "text"], newText);
      next = set(next, [...base, "level"], op.level === "must" ? undefined : op.level);
      next = set(next, [...base, "version"], version + 1);
      return { text: set(next, [...base, "history"], [...(r.history ?? []), earlier]) };
    }

    case "addRequirement": {
      const id = trimmed(op.id);
      const bad = checkNewId(id, ctx, doc);
      if (bad !== undefined) return { error: bad };
      const body = trimmed(op.text);
      if (body === "") return { error: "A requirement says something." };
      return { text: append(text, "requirements", { id, text: body, ...(op.level === "must" ? {} : { level: op.level }) }) };
    }

    case "setStory": {
      const found = doc.stories.find((e) => e.value.id === op.id);
      if (found === undefined) return notFound({ kind: "story", id: op.id });
      if (trimmed(op.as) === "" || trimmed(op.want) === "") return { error: "A story says who (as) and what (want)." };
      const base: JSONPath = ["stories", found.index];
      let next = set(text, [...base, "as"], trimmed(op.as));
      next = set(next, [...base, "want"], trimmed(op.want));
      return { text: set(next, [...base, "soThat"], trimmed(op.soThat) === "" ? undefined : trimmed(op.soThat)) };
    }

    case "addStory": {
      const id = trimmed(op.id);
      const bad = checkNewId(id, ctx, doc);
      if (bad !== undefined) return { error: bad };
      if (trimmed(op.as) === "" || trimmed(op.want) === "") return { error: "A story says who (as) and what (want)." };
      const soThat = trimmed(op.soThat);
      return { text: append(text, "stories", { id, as: trimmed(op.as), want: trimmed(op.want), ...(soThat === "" ? {} : { soThat }) }) };
    }

    case "setValue": {
      const found = doc.values.find((e) => e.value.id === op.id);
      if (found === undefined) return notFound({ kind: "value", id: op.id });
      const v = found.value;
      if (v.deprecation !== undefined) return { error: `${op.id} is deprecated.` };
      const bad = checkValue(v.type, op.value) ?? (op.dark === undefined || op.dark === "" ? undefined : checkValue("color", op.dark));
      if (bad !== undefined) return { error: bad };
      const dark = op.dark === "" ? undefined : op.dark;
      if (JSON.stringify(op.value) === JSON.stringify(v.value) && dark === v.dark) return { text };
      const reason = trimmed(op.reason);
      if (reason === "") return { error: "Say why the value changes; what it was is kept with the reason." };
      const base: JSONPath = ["values", found.index];
      const earlier = { value: v.value, ...(v.dark === undefined ? {} : { dark: v.dark }), reason, date: ctx.today };
      let next = set(text, [...base, "value"], op.value);
      if (v.type === "color") next = set(next, [...base, "dark"], dark);
      return { text: set(next, [...base, "history"], [...(v.history ?? []), earlier]) };
    }

    case "setValueDescription": {
      const found = doc.values.find((e) => e.value.id === op.id);
      if (found === undefined) return notFound({ kind: "value", id: op.id });
      const description = trimmed(op.description);
      return { text: set(text, ["values", found.index, "description"], description === "" ? undefined : description) };
    }

    case "addValue": {
      const id = trimmed(op.id);
      const bad = checkNewId(id, ctx, doc) ?? checkValue(op.type, op.value);
      if (bad !== undefined) return { error: bad };
      const unit = op.type === "number" && op.unit !== undefined && trimmed(op.unit) !== "" ? trimmed(op.unit) : undefined;
      const description = op.description === undefined ? "" : trimmed(op.description);
      return {
        text: append(text, "values", {
          id,
          type: op.type,
          value: op.value,
          ...(unit === undefined ? {} : { unit }),
          ...(description === "" ? {} : { description }),
        }),
      };
    }

    case "addRef":
    case "removeRef": {
      const at = find(doc, op.subject);
      if (at === undefined) return notFound(op.subject);
      if (op.field === "requirements" && op.subject.kind !== "story") return { error: "Only a story names requirements." };
      const ref = trimmed(op.ref);
      const current = currentRefs(doc, op.subject, op.field);
      if (op.op === "addRef") {
        if (ref === "") return { error: "Name what it refers to." };
        if (op.subject.kind !== "item" && ref.replace(/^[^#]*#/, "").replace(/@\d+$/, "") === op.subject.id) {
          return { error: `${op.subject.id} can't refer to itself.` };
        }
        if (current.includes(ref)) return { text };
        return { text: set(text, [...at.path, op.field], [...current, ref]) };
      }
      const left = current.filter((r) => r !== ref);
      return { text: set(text, [...at.path, op.field], left.length === 0 ? undefined : left) };
    }

    case "deprecate": {
      const at = find(doc, op.subject);
      if (at === undefined) return notFound(op.subject);
      if (at.deprecated) return { text };
      const reason = trimmed(op.reason);
      if (reason === "") return { error: "Say why it is no longer wanted; the reason is the record." };
      const replacedBy = op.replacedBy.map(trimmed).filter((r) => r !== "");
      return { text: set(text, [...at.path, "deprecation"], { reason, ...(replacedBy.length === 0 ? {} : { replacedBy }), date: ctx.today }) };
    }

    case "restore": {
      const at = find(doc, op.subject);
      if (at === undefined) return notFound(op.subject);
      return { text: set(text, [...at.path, "deprecation"], undefined) };
    }

    case "addGroundwork": {
      if (doc.shared === undefined) return { error: "Only a shared part has groundwork." };
      const body = trimmed(op.text);
      if (body === "") return { error: "Groundwork says what the app must already be like." };
      if (doc.groundwork?.some((g) => g.value.text === body) === true) return { error: "That is already in the groundwork." };
      if (doc.groundwork === undefined) return { text: set(text, ["groundwork"], [body]) };
      if (countRaw(text, "groundwork") === undefined) return { error: "groundwork in the file isn't a list. Fix it as JSON first." };
      return { text: append(text, "groundwork", body) };
    }

    case "setGroundwork": {
      const g = groundworkAt(doc, op.index, op.was);
      if (g === undefined) return groundworkMoved;
      const body = trimmed(op.text);
      if (body === "") return { error: "Groundwork says what the app must already be like. To drop it, remove it." };
      if (body === g.text) return { text };
      const base: JSONPath = ["groundwork", op.index];
      return { text: g.ways.length === 0 ? set(text, base, body) : set(text, [...base, "text"], body) };
    }

    case "removeGroundwork": {
      if (groundworkAt(doc, op.index, op.was) === undefined) return groundworkMoved;
      // The last one takes the list with it: an empty groundwork isn't written.
      const last = (countRaw(text, "groundwork") ?? 0) <= 1;
      return { text: set(text, last ? ["groundwork"] : ["groundwork", op.index], undefined) };
    }

    case "addGroundworkWay": {
      const g = groundworkAt(doc, op.index, op.was);
      if (g === undefined) return groundworkMoved;
      const way = trimmed(op.way);
      if (way === "") return { error: "A known way says how to make it true." };
      if (g.ways.includes(way)) return { error: "That way is already listed." };
      const base: JSONPath = ["groundwork", op.index];
      // The first way turns the sentence into { text, ways }.
      if (g.ways.length === 0) return { text: set(text, base, groundworkJson(g.text, [way])) };
      return { text: set(text, [...base, "ways", g.ways.length], way, true) };
    }

    case "setGroundworkWay":
    case "removeGroundworkWay": {
      const g = groundworkAt(doc, op.index, op.was);
      if (g?.ways[op.way] !== op.wayWas) return groundworkMoved;
      const base: JSONPath = ["groundwork", op.index];
      if (op.op === "removeGroundworkWay") {
        // Without its last way, it is a sentence again.
        if (g.ways.length === 1) return { text: set(text, base, groundworkJson(g.text, [])) };
        return { text: set(text, [...base, "ways", op.way], undefined) };
      }
      const way = trimmed(op.text);
      if (way === "") return { error: "A known way says how to make it true. To drop it, remove it." };
      if (way === op.wayWas) return { text };
      if (g.ways.includes(way)) return { error: "That way is already listed." };
      return { text: set(text, [...base, "ways", op.way], way) };
    }
  }
}

function currentRefs(doc: ItemDoc, subject: Subject, field: "related" | "requirements"): string[] {
  if (subject.kind === "item") return [...doc.related];
  if (subject.kind === "story") {
    const s = doc.stories.find((e) => e.value.id === subject.id)?.value;
    return [...((field === "requirements" ? s?.requirements : s?.related) ?? [])];
  }
  const list = subject.kind === "requirement" ? doc.requirements : doc.values;
  return [...(list.find((e) => e.value.id === subject.id)?.value.related ?? [])];
}

/** The one range that changed between two texts, for an edit that leaves the rest alone. */
export function diffRange(before: string, after: string): { start: number; end: number; text: string } {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  return { start, end: endBefore, text: after.slice(start, endAfter) };
}

/** The next id after the highest one with this prefix: "SYN-" → "SYN-30". */
export function nextId(prefix: string, ids: Iterable<string>): string {
  let max = 0;
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue;
    const n = Number(id.slice(prefix.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return `${prefix}${max + 1}`;
}

/** The prefix most of these ids share before their number: ["SYN-1", "SYN-4"] → "SYN-". */
export function commonPrefix(ids: readonly string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const m = /^(.*?)\d+$/.exec(id);
    if (m?.[1] !== undefined && m[1] !== "") counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  }
  let best: string | undefined;
  for (const [prefix, n] of counts) if (best === undefined || n > (counts.get(best) ?? 0)) best = prefix;
  return best;
}
