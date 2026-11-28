// Ids wherever they are written: hover to read them, go to where they are
// defined, and find everything that refers to them, in the spec and the code.
import * as vscode from "vscode";
import { citationLocation, describeEntry, describeItem, toLocation, toRange } from "./describe";
import { within } from "./model/position";
import { refsTo, waiverOf, type Target } from "./model/spec";
import type { FolderState, SpecWorkspace } from "./workspace";

interface Hit {
  readonly state: FolderState;
  readonly target: Target;
  readonly range: vscode.Range;
}

/** An id as it is written in prose or code: no leading `#`, no `@version`, no trailing dot. */
const ID_WORD = /[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?/;

export function hitAt(ws: SpecWorkspace, doc: vscode.TextDocument, position: vscode.Position): Hit | undefined {
  if (doc.uri.scheme !== "file") return undefined;
  const state = ws.stateFor(doc.uri);
  if (state === undefined) return undefined;
  const file = doc.uri.fsPath;
  const pos = { line: position.line, character: position.character };
  if (ws.isSpecFile(state, file)) {
    for (const ref of state.spec.refs) {
      if (ref.target !== undefined && within(ref.span, file, pos)) return { state, target: ref.target, range: toRange(ref.span) };
    }
    for (const item of state.spec.items.values()) {
      if (item.file !== file) continue;
      for (const entry of item.entries) {
        if (within(entry.span, file, pos)) return { state, target: { kind: "entry", entry, version: undefined }, range: toRange(entry.span) };
      }
      if (within(item.titleSpan, file, pos)) return { state, target: { kind: "item", item }, range: toRange(item.titleSpan) };
    }
  }
  const word = doc.getWordRangeAtPosition(position, ID_WORD);
  if (word === undefined) return undefined;
  const entry = state.spec.entries.get(doc.getText(word));
  return entry === undefined ? undefined : { state, target: { kind: "entry", entry, version: undefined }, range: word };
}

const definitionOf = (target: Target): vscode.Location =>
  toLocation(target.kind === "entry" ? target.entry.span : target.item.titleSpan);

export function referencesOf(ws: SpecWorkspace, state: FolderState, target: Target, includeDeclaration: boolean): vscode.Location[] {
  const locations = includeDeclaration ? [definitionOf(target)] : [];
  for (const ref of refsTo(state.spec, target)) locations.push(toLocation(ref.span));
  if (target.kind === "entry") for (const c of ws.citationsOf(state, target.entry.id)) locations.push(citationLocation(c));
  return locations;
}

export function registerLanguage(ws: SpecWorkspace): vscode.Disposable {
  const everywhere: vscode.DocumentSelector = { scheme: "file" };
  const specFiles: vscode.DocumentSelector = { scheme: "file", pattern: "**/.spec/**/*.json" };
  const lensChanged = new vscode.EventEmitter<void>();

  return vscode.Disposable.from(
    lensChanged,
    ws.onDidChange(() => {
      lensChanged.fire();
    }),
    vscode.languages.registerHoverProvider(everywhere, {
      provideHover(doc, position) {
        const hit = hitAt(ws, doc, position);
        if (hit === undefined) return undefined;
        const md = hit.target.kind === "entry" ? describeEntry(ws, hit.state, hit.target.entry) : describeItem(ws, hit.state, hit.target.item);
        return new vscode.Hover(md, hit.range);
      },
    }),
    vscode.languages.registerDefinitionProvider(everywhere, {
      provideDefinition(doc, position) {
        const hit = hitAt(ws, doc, position);
        return hit === undefined ? undefined : definitionOf(hit.target);
      },
    }),
    vscode.languages.registerReferenceProvider(everywhere, {
      provideReferences(doc, position, context) {
        const hit = hitAt(ws, doc, position);
        return hit === undefined ? undefined : referencesOf(ws, hit.state, hit.target, context.includeDeclaration);
      },
    }),
    vscode.languages.registerCodeLensProvider(specFiles, {
      onDidChangeCodeLenses: lensChanged.event,
      provideCodeLenses(doc) {
        const state = ws.stateFor(doc.uri);
        if (state === undefined || !ws.hasCoverage(state)) return [];
        if (!vscode.workspace.getConfiguration("specExplorer", doc.uri).get<boolean>("codeLens", true)) return [];
        const lenses: vscode.CodeLens[] = [];
        for (const item of state.spec.items.values()) {
          if (item.file !== doc.uri.fsPath) continue;
          for (const entry of item.entries) {
            if (entry.kind !== "requirement") continue;
            const range = toRange(entry.span);
            const waiver = waiverOf(state.spec, entry);
            const citations = ws.citationsOf(state, entry.id);
            if (waiver !== undefined) {
              lenses.push(new vscode.CodeLens(range, { title: `$(eye-closed) waived: ${waiver.reason ?? "no reason given"}`, command: "" }));
            } else if (citations.length === 0) {
              lenses.push(new vscode.CodeLens(range, { title: "$(circle-large-outline) not cited in the code", command: "" }));
            } else {
              lenses.push(
                new vscode.CodeLens(range, {
                  title: `$(references) ${citations.length} citation${citations.length === 1 ? "" : "s"}`,
                  command: "editor.action.showReferences",
                  arguments: [doc.uri, range.start, citations.map(citationLocation)],
                }),
              );
            }
          }
        }
        return lenses;
      },
    }),
  );
}
