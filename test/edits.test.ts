import { describe, expect, test } from "bun:test";
import { parse } from "jsonc-parser/lib/esm/main.js";
import { applyOp, commonPrefix, diffRange, nextId, type EditContext } from "../src/editor/edits";
import type { Op } from "../src/editor/protocol";

const ctx: EditContext = { today: "2026-11-28", ids: new Set(["OLD-9"]) };

const file = (o: unknown): string => `${JSON.stringify(o, null, 2)}\n`;

const pairing = file({
  $schema: "x",
  title: "Pairing",
  summary: "How a device joins.",
  requirements: [
    { id: "SYN-9", text: "A device joins by QR code." },
    { id: "SYN-21", text: "Either device shows the code.", level: "should" },
  ],
  values: [{ id: "pairing.lifetime", type: "duration", value: "10min" }],
  related: ["other"],
});

function run(text: string, op: Op): string {
  const result = applyOp(text, op, ctx);
  if ("error" in result) throw new Error(result.error);
  return result.text;
}

function fails(text: string, op: Op): string {
  const result = applyOp(text, op, ctx);
  if (!("error" in result)) throw new Error("expected an error");
  return result.error;
}

// A file's object, for checking what an edit made of it.
const read = (text: string): unknown => parse(text);

describe("requirements", () => {
  test("a wording fix is just an edit", () => {
    const out = run(pairing, { op: "setRequirement", id: "SYN-9", text: "A device joins by a QR code.", level: "must" });
    expect(read(out)).toMatchObject({ requirements: [{ id: "SYN-9", text: "A device joins by a QR code." }, {}] });
    expect(out).not.toContain("version");
  });

  test("a change of meaning is a new version, with what it said and why", () => {
    const out = run(pairing, { op: "setRequirement", id: "SYN-21", text: "Either device shows the code, for 5 minutes.", level: "must", reason: "Codes leaked." });
    expect(read(out)).toMatchObject({
      requirements: [
        {},
        {
          id: "SYN-21",
          text: "Either device shows the code, for 5 minutes.",
          version: 2,
          history: [{ version: 1, text: "Either device shows the code.", level: "should", reason: "Codes leaked.", date: "2026-11-28" }],
        },
      ],
    });
    expect(out).not.toContain('"level": "must"');
    // Keys in the format's order: id, text, level, version, history.
    expect(out.indexOf('"version": 2')).toBeLessThan(out.indexOf('"history"'));
    expect(out.indexOf('"text": "Either device shows the code, for')).toBeLessThan(out.indexOf('"version": 2'));
  });

  test("a change of level needs a reason", () => {
    expect(fails(pairing, { op: "setRequirement", id: "SYN-9", text: "A device joins by QR code.", level: "may" })).toContain("say why");
  });

  test("a deprecated requirement keeps its words", () => {
    const deprecated = run(pairing, { op: "deprecate", subject: { kind: "requirement", id: "SYN-9" }, reason: "Gone.", replacedBy: [] });
    expect(fails(deprecated, { op: "setRequirement", id: "SYN-9", text: "Changed.", level: "must" })).toContain("deprecated");
  });

  test("a new one goes at the end of the list, with a fresh id", () => {
    const out = run(pairing, { op: "addRequirement", id: "SYN-22", text: "  It works offline.  ", level: "may" });
    expect(read(out)).toMatchObject({ requirements: [{}, {}, { id: "SYN-22", text: "It works offline.", level: "may" }] });
    expect(fails(pairing, { op: "addRequirement", id: "SYN-9", text: "x", level: "must" })).toContain("already used");
    expect(fails(pairing, { op: "addRequirement", id: "OLD-9", text: "x", level: "must" })).toContain("never used twice");
  });

  test("the first one makes the list, before values and related", () => {
    const bare = file({ title: "T", values: [], related: ["x"] });
    const out = run(bare, { op: "addRequirement", id: "A-1", text: "One.", level: "must" });
    expect(out.indexOf('"requirements"')).toBeLessThan(out.indexOf('"values"'));
    expect(read(out)).toMatchObject({ requirements: [{ id: "A-1", text: "One." }] });
  });
});

describe("values, stories, references", () => {
  test("a changed value keeps what it was, and why", () => {
    const out = run(pairing, { op: "setValue", id: "pairing.lifetime", value: "5min", reason: "Shorter leaks less." });
    expect(read(out)).toMatchObject({
      values: [{ id: "pairing.lifetime", value: "5min", history: [{ value: "10min", reason: "Shorter leaks less.", date: "2026-11-28" }] }],
    });
    expect(fails(pairing, { op: "setValue", id: "pairing.lifetime", value: "5min", reason: "" })).toContain("Say why");
    expect(fails(pairing, { op: "setValue", id: "pairing.lifetime", value: "five minutes", reason: "x" })).toContain("isn't a duration");
  });

  test("a value of each type is checked", () => {
    expect(fails(pairing, { op: "addValue", id: "c", type: "color", value: "blue" })).toContain("hex");
    const out = run(pairing, { op: "addValue", id: "retry.max", type: "number", value: 5, unit: "times", description: "How often." });
    expect(read(out)).toMatchObject({ values: [{}, { id: "retry.max", type: "number", value: 5, unit: "times", description: "How often." }] });
  });

  test("stories: a new one, and soThat removed when emptied", () => {
    let out = run(pairing, { op: "addStory", id: "US-1", as: "a user", want: "to pair", soThat: "it syncs" });
    expect(out.indexOf('"stories"')).toBeLessThan(out.indexOf('"requirements"'));
    out = run(out, { op: "setStory", id: "US-1", as: "a user", want: "to pair", soThat: "" });
    expect(read(out)).toMatchObject({ stories: [{ id: "US-1", as: "a user", want: "to pair" }] });
    expect(out).not.toContain("soThat");
    out = run(out, { op: "addRef", subject: { kind: "story", id: "US-1" }, field: "requirements", ref: "#SYN-9" });
    expect(read(out)).toMatchObject({ stories: [{ requirements: ["#SYN-9"] }] });
  });

  test("references are added once and removed with their list", () => {
    const subject = { kind: "requirement", id: "SYN-9" } as const;
    let out = run(pairing, { op: "addRef", subject, field: "related", ref: "#SYN-21" });
    expect(run(out, { op: "addRef", subject, field: "related", ref: "#SYN-21" })).toBe(out);
    out = run(out, { op: "removeRef", subject, field: "related", ref: "#SYN-21" });
    expect(out).toBe(pairing);
    expect(fails(pairing, { op: "addRef", subject, field: "related", ref: "#SYN-9@1" })).toContain("itself");
  });

  test("deprecating and restoring an item", () => {
    const out = run(pairing, { op: "deprecate", subject: { kind: "item" }, reason: "Merged into Sync.", replacedBy: ["sync"] });
    expect(read(out)).toMatchObject({ deprecation: { reason: "Merged into Sync.", replacedBy: ["sync"], date: "2026-11-28" } });
    expect(out.indexOf('"deprecation"')).toBeLessThan(out.indexOf('"requirements"'));
    expect(run(out, { op: "restore", subject: { kind: "item" } })).toBe(pairing);
  });

  test("the title can't be emptied; the summary can", () => {
    expect(fails(pairing, { op: "setItemText", field: "title", value: " " })).toContain("title");
    expect(run(pairing, { op: "setItemText", field: "summary", value: "" })).not.toContain("summary");
  });

  test("an edit to a file that isn't JSON is refused", () => {
    expect(fails("{ \"title\": ", { op: "setItemText", field: "title", value: "x" })).toContain("isn't valid JSON");
  });
});

describe("helpers", () => {
  test("ids", () => {
    expect(nextId("SYN-", ["SYN-1", "SYN-29", "SYN-3", "SYNC-40", "tandem.SYN-50"])).toBe("SYN-30");
    expect(commonPrefix(["tandem.SYN-1", "tandem.SYN-4", "tandem.TRG-1"])).toBe("tandem.SYN-");
    expect(commonPrefix([])).toBeUndefined();
  });

  test("the changed range", () => {
    expect(diffRange("abcdef", "abXYef")).toEqual({ start: 2, end: 4, text: "XY" });
    expect(diffRange("same", "same")).toEqual({ start: 4, end: 4, text: "" });
  });
});
