import * as vscode from "vscode";
import { citationLocation, toRange } from "./describe";
import { entryAnchor } from "./editor/protocol";
import { activeSpecEditorFile, SpecEditorProvider, VIEW_TYPE } from "./editor/provider";
import { startDiagnostics } from "./diagnostics";
import { registerLanguage } from "./language";
import { breadcrumb, formatValue, type Entry } from "./model/spec";
import { EntryNode, GroundworkItemNode, SpecTree } from "./tree";
import { SpecWorkspace, type FolderState } from "./workspace";

const ENTRY_ICONS = { story: "person", requirement: "law", value: "symbol-constant" } as const;

function entrySummary(entry: Entry): string {
  if (entry.kind === "requirement") return entry.requirement.text;
  if (entry.kind === "story") return `As ${entry.story.as}, I want ${entry.story.want}`;
  return formatValue(entry.value.value, entry.value.unit);
}

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("Spec");
  const ws = new SpecWorkspace(log);
  const tree = new SpecTree(ws);
  const view = vscode.window.createTreeView("specExplorer.outline", { treeDataProvider: tree, showCollapseAll: true });
  const editor = new SpecEditorProvider(context.extensionUri, ws, log);

  const goToId = async (): Promise<void> => {
    interface Pick extends vscode.QuickPickItem {
      readonly entry: Entry;
    }
    const picks: Pick[] = ws.all.flatMap((state: FolderState) =>
      [...state.spec.entries.values()].map((entry) => ({
        label: `$(${ENTRY_ICONS[entry.kind]}) ${entry.id}`,
        description: [ws.all.length > 1 ? state.folder.name : "", ...breadcrumb(entry.item)].filter((s) => s !== "").join(" › "),
        detail: entrySummary(entry),
        entry,
      })),
    );
    const pick = await vscode.window.showQuickPick(picks, {
      placeHolder: "Find a story, requirement or value by its id or words",
      matchOnDescription: true,
      matchOnDetail: true,
    });
    if (pick !== undefined) await editor.open(pick.entry.item.file, entryAnchor(pick.entry.id));
  };

  const findCitations = async (node: unknown): Promise<void> => {
    if (!(node instanceof EntryNode)) return;
    const citations = ws.citationsOf(node.state, node.entry.id);
    if (citations.length === 0) {
      void vscode.window.showInformationMessage(`No code cites ${node.entry.id}.`);
      return;
    }
    const uri = vscode.Uri.file(node.entry.span.file);
    await vscode.window.showTextDocument(uri, { selection: toRange(node.entry.span) });
    await vscode.commands.executeCommand("editor.action.showReferences", uri, toRange(node.entry.span).start, citations.map(citationLocation));
  };

  // The outline follows the cursor in a spec file.
  const follow = vscode.window.onDidChangeTextEditorSelection((e) => {
    if (!view.visible || e.textEditor.document.uri.scheme !== "file") return;
    const state = ws.stateFor(e.textEditor.document.uri);
    if (state === undefined || !ws.isSpecFile(state, e.textEditor.document.uri.fsPath)) return;
    const node = tree.nodeAt(state, e.textEditor.document.uri.fsPath, e.selections[0]?.active.line ?? 0);
    if (node !== undefined) {
      view.reveal(node, { select: true, focus: false }).then(undefined, () => undefined);
    }
  });

  context.subscriptions.push(
    log,
    ws,
    tree,
    view,
    follow,
    startDiagnostics(ws),
    registerLanguage(ws),
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, editor, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: false,
    }),
    // At an entry by its id, or at a groundwork item by its place in the list.
    vscode.commands.registerCommand("specExplorer.reveal", async (file: unknown, entryId: unknown, groundwork: unknown) => {
      if (typeof file !== "string") return;
      if (typeof groundwork === "number" && Number.isInteger(groundwork) && groundwork >= 0) await editor.open(file, { kind: "groundwork", index: groundwork });
      else await editor.open(file, entryAnchor(typeof entryId === "string" ? entryId : undefined));
    }),
    vscode.commands.registerCommand("specExplorer.openAsJson", async () => {
      const uri = activeSpecEditorFile();
      if (uri !== undefined) await vscode.window.showTextDocument(uri, { preview: false });
    }),
    vscode.commands.registerCommand("specExplorer.openInSpecEditor", async (uri: unknown) => {
      const target = uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor?.document.uri;
      if (target === undefined) return;
      const selection = vscode.window.activeTextEditor?.document.uri.fsPath === target.fsPath ? vscode.window.activeTextEditor.selection.active.line : undefined;
      const state = ws.stateFor(target);
      const node = state === undefined || selection === undefined ? undefined : tree.nodeAt(state, target.fsPath, selection);
      await editor.open(
        target.fsPath,
        node instanceof EntryNode ? entryAnchor(node.entry.id) : node instanceof GroundworkItemNode ? { kind: "groundwork", index: node.index } : undefined,
      );
    }),
    vscode.commands.registerCommand("specExplorer.refresh", () => ws.reloadAll()),
    vscode.commands.registerCommand("specExplorer.goToId", goToId),
    vscode.commands.registerCommand("specExplorer.findCitations", findCitations),
    vscode.commands.registerCommand("specExplorer.copyId", async (node: unknown) => {
      if (!(node instanceof EntryNode)) return;
      await vscode.env.clipboard.writeText(node.entry.id);
      vscode.window.setStatusBarMessage(`Copied ${node.entry.id}`, 2000);
    }),
  );

  ws.start().catch((error: unknown) => {
    log.appendLine(`Couldn't start: ${String(error)}`);
  });
}

export function deactivate(): void {
  // Everything is disposed through the extension context.
}
