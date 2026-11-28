// What the spec editor's page and the extension say to each other. Both ends
// parse what they receive through these schemas (keel.JSN-2): a message
// crossing into the page, or out of it, is data that nobody has checked yet.
import { z } from "zod";

// No code generated with eval: the webview's content policy forbids it, and in
// the extension host the check for it touches `navigator`, which VS Code warns about.
z.config({ jitless: true });

export const Level = z.enum(["must", "should", "may"]);
export type Level = z.infer<typeof Level>;

export const Scalar = z.union([z.string(), z.number(), z.array(z.string())]);
export type Scalar = z.infer<typeof Scalar>;

export const VALUE_TYPES = ["color", "dimension", "duration", "number", "text", "font", "list"] as const;
export const ValueType = z.enum(VALUE_TYPES);
export type ValueType = z.infer<typeof ValueType>;

/** A pointer, resolved for showing: where it leads and what to call it. */
const RefView = z.object({
  text: z.string(),
  label: z.string(),
  hint: z.string().optional(),
  file: z.string().optional(),
  entryId: z.string().optional(),
  broken: z.boolean(),
});
export type RefView = z.infer<typeof RefView>;

const CitationView = z.object({ file: z.string(), rel: z.string(), line: z.number(), character: z.number() });
export type CitationView = z.infer<typeof CitationView>;

const DeprecationView = z.object({
  reason: z.string(),
  date: z.string().optional(),
  replacedBy: z.array(RefView),
  /** It is the item's, or a parent's, not the entry's own. */
  inherited: z.boolean(),
});
export type DeprecationView = z.infer<typeof DeprecationView>;

const Waived = z.object({ reason: z.string().optional() });

const entryCommon = {
  id: z.string(),
  deprecation: DeprecationView.optional(),
  waived: Waived.optional(),
  related: z.array(RefView),
  incoming: z.array(RefView),
  citations: z.array(CitationView),
  problems: z.array(z.string()),
};

export const RequirementView = z.object({
  ...entryCommon,
  kind: z.literal("requirement"),
  text: z.string(),
  level: Level,
  version: z.number(),
  history: z.array(
    z.object({ version: z.number(), text: z.string(), level: z.string().optional(), reason: z.string().optional(), date: z.string().optional() }),
  ),
});
export type RequirementView = z.infer<typeof RequirementView>;

export const StoryView = z.object({
  ...entryCommon,
  kind: z.literal("story"),
  as: z.string(),
  want: z.string(),
  soThat: z.string().optional(),
  requirements: z.array(RefView),
});
export type StoryView = z.infer<typeof StoryView>;

export const ValueView = z.object({
  ...entryCommon,
  kind: z.literal("value"),
  type: z.string(),
  value: Scalar,
  display: z.string(),
  unit: z.string().optional(),
  dark: z.string().optional(),
  description: z.string().optional(),
  override: z.object({ display: z.string(), reason: z.string().optional() }).optional(),
  history: z.array(z.object({ display: z.string(), reason: z.string().optional(), date: z.string().optional() })),
});
export type ValueView = z.infer<typeof ValueView>;

const ChildView = z.object({
  title: z.string(),
  summary: z.string().optional(),
  file: z.string(),
  logo: z.string().optional(),
  coverage: z.object({ cited: z.number(), total: z.number() }).optional(),
  deprecated: z.boolean(),
  waived: z.boolean(),
  counts: z.string(),
});
export type ChildView = z.infer<typeof ChildView>;

/** Something a pointer can name, for picking one. */
const RefOption = z.object({ ref: z.string(), label: z.string(), kind: z.enum(["item", "story", "requirement", "value"]) });
export type RefOption = z.infer<typeof RefOption>;

export const ViewState = z.object({
  type: z.literal("state"),
  file: z.string(),
  rel: z.string(),
  coverage: z.boolean(),
  item: z.object({
    id: z.string(),
    title: z.string(),
    summary: z.string().optional(),
    description: z.string().optional(),
    shared: z.string().optional(),
    logo: z.string().optional(),
    deprecation: DeprecationView.optional(),
    waived: Waived.optional(),
    coverage: z.object({ cited: z.number(), total: z.number() }).optional(),
    breadcrumb: z.array(z.object({ title: z.string(), file: z.string() })),
    figures: z.array(z.object({ src: z.string(), alt: z.string().optional(), caption: z.string().optional() })),
    /** It is a shared part's own index.json: the one place groundwork goes. */
    sharedPart: z.boolean(),
    /** A shared part's groundwork: what a product must already be like before the part is built. `index` is its place in the file's list. */
    groundwork: z.array(z.object({ index: z.number().int().min(0), text: z.string(), ways: z.array(z.string()) })),
    related: z.array(RefView),
    incoming: z.array(RefView),
    problems: z.array(z.object({ message: z.string(), line: z.number(), error: z.boolean() })),
  }),
  children: z.array(ChildView),
  stories: z.array(StoryView),
  requirements: z.array(RequirementView),
  values: z.array(ValueView),
  /** What a new entry's id would be. */
  suggest: z.object({ requirement: z.string(), story: z.string(), value: z.string() }),
  options: z.array(RefOption),
  /** Every named value's id, with what it is, for showing next to its name in text. */
  valueNames: z.record(z.string(), z.string()),
});
export type ViewState = z.infer<typeof ViewState>;

/** A place on the page to scroll to: an entry by its id, or a groundwork item, which has no id, by its place in the list. */
export const Anchor = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("entry"), id: z.string().min(1) }),
  z.object({ kind: z.literal("groundwork"), index: z.number().int().min(0) }),
]);
export type Anchor = z.infer<typeof Anchor>;

export const entryAnchor = (id: string | undefined): Anchor | undefined => (id === undefined ? undefined : { kind: "entry", id });

/** What an edit is about: the item itself, or one of its entries by id. */
export const Subject = z.union([
  z.object({ kind: z.literal("item") }),
  z.object({ kind: z.enum(["story", "requirement", "value"]), id: z.string().min(1) }),
]);
export type Subject = z.infer<typeof Subject>;

/** A groundwork item: its place in the file's list, and what it says there. */
const groundworkAt = { index: z.number().int().min(0), was: z.string() };
/** One of its known ways: its place in the item's list, and what it says there. */
const wayAt = { way: z.number().int().min(0), wayWas: z.string() };

export const Op = z.discriminatedUnion("op", [
  z.object({ op: z.literal("setItemText"), field: z.enum(["title", "summary", "description"]), value: z.string() }),
  /** With a reason, a new version; without, a fix of wording. */
  z.object({ op: z.literal("setRequirement"), id: z.string(), text: z.string(), level: Level, reason: z.string().optional() }),
  z.object({ op: z.literal("addRequirement"), id: z.string(), text: z.string(), level: Level }),
  z.object({ op: z.literal("setStory"), id: z.string(), as: z.string(), want: z.string(), soThat: z.string() }),
  z.object({ op: z.literal("addStory"), id: z.string(), as: z.string(), want: z.string(), soThat: z.string() }),
  z.object({ op: z.literal("setValue"), id: z.string(), value: Scalar, dark: z.string().optional(), reason: z.string() }),
  z.object({ op: z.literal("setValueDescription"), id: z.string(), description: z.string() }),
  z.object({
    op: z.literal("addValue"),
    id: z.string(),
    type: ValueType,
    value: Scalar,
    unit: z.string().optional(),
    description: z.string().optional(),
  }),
  z.object({ op: z.literal("addRef"), subject: Subject, field: z.enum(["related", "requirements"]), ref: z.string() }),
  z.object({ op: z.literal("removeRef"), subject: Subject, field: z.enum(["related", "requirements"]), ref: z.string() }),
  z.object({ op: z.literal("deprecate"), subject: Subject, reason: z.string(), replacedBy: z.array(z.string()) }),
  z.object({ op: z.literal("restore"), subject: Subject }),
  // Groundwork has no id and no history: an edit is just an edit, and removing
  // one is a delete, since nothing cites it. An item is named by its place in
  // the file's list and the text it had, so an edit made against a list that has
  // changed since is refused rather than made to the wrong item.
  z.object({ op: z.literal("addGroundwork"), text: z.string() }),
  z.object({ op: z.literal("setGroundwork"), ...groundworkAt, text: z.string() }),
  z.object({ op: z.literal("removeGroundwork"), ...groundworkAt }),
  z.object({ op: z.literal("addGroundworkWay"), ...groundworkAt, way: z.string() }),
  z.object({ op: z.literal("setGroundworkWay"), ...groundworkAt, ...wayAt, text: z.string() }),
  z.object({ op: z.literal("removeGroundworkWay"), ...groundworkAt, ...wayAt }),
]);
export type Op = z.infer<typeof Op>;

export const ToExtension = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("edit"), op: Op }),
  z.object({ type: z.literal("open"), file: z.string(), entryId: z.string().optional() }),
  z.object({ type: z.literal("openCode"), file: z.string(), line: z.number(), character: z.number() }),
  z.object({ type: z.literal("showJson"), entryId: z.string().optional() }),
  z.object({ type: z.literal("copy"), text: z.string() }),
]);
export type ToExtension = z.infer<typeof ToExtension>;

export const ToPage = z.discriminatedUnion("type", [
  ViewState,
  z.object({ type: z.literal("reveal"), at: Anchor }),
  z.object({ type: z.literal("error"), message: z.string() }),
  z.object({ type: z.literal("missing"), message: z.string() }),
]);
export type ToPage = z.infer<typeof ToPage>;
