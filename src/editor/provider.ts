// The spec editor: an item file shown as the part of the spec it is, and
// edited through its text, so undo, save, git and anyone else editing the
// file all keep working.
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { toRange } from "../describe";
import type { SpecWorkspace } from "../workspace";
import { applyOp, diffRange } from "./edits";
import { entryAnchor, ToExtension, type Anchor, type ToPage } from "./protocol";
import { buildState } from "./view";

export const VIEW_TYPE = "specExplorer.itemEditor";

const today = (): string => {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

interface Panel {
  readonly panel: vscode.WebviewPanel;
  readonly document: vscode.TextDocument;
  ready: boolean;
  reveal: Anchor | undefined;
}

export class SpecEditorProvider implements vscode.CustomTextEditorProvider {
  private readonly panels = new Set<Panel>();

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly ws: SpecWorkspace,
    private readonly log: vscode.OutputChannel,
  ) {}

  /** Opens an item file in the spec editor, scrolled to an entry or groundwork item if one is named. */
  async open(file: string, at?: Anchor): Promise<void> {
    const uri = vscode.Uri.file(file);
    const existing = [...this.panels].find((p) => p.document.uri.fsPath === file);
    if (existing !== undefined && at !== undefined) existing.reveal = at;
    await vscode.commands.executeCommand("vscode.openWith", uri, VIEW_TYPE);
    const opened = existing ?? [...this.panels].find((p) => p.document.uri.fsPath === file);
    if (opened === undefined) return;
    if (at !== undefined) opened.reveal = at;
    this.flushReveal(opened);
  }

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const state = this.ws.stateFor(document.uri);
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.extensionUri, "dist"),
        vscode.Uri.joinPath(this.extensionUri, "media"),
        ...(state === undefined ? [] : [vscode.Uri.file(state.spec.dir)]),
      ],
    };
    panel.webview.html = this.html(panel.webview);
    const entry: Panel = { panel, document, ready: false, reveal: undefined };
    this.panels.add(entry);

    const subscriptions = [
      this.ws.onDidChange(() => {
        this.post(entry);
      }),
      panel.webview.onDidReceiveMessage((message: unknown) => {
        this.receive(entry, message).catch((error: unknown) => {
          this.send(entry, { type: "error", message: String(error) });
        });
      }),
      panel.onDidChangeViewState(() => {
        if (panel.visible) this.post(entry);
      }),
    ];
    panel.onDidDispose(() => {
      this.panels.delete(entry);
      for (const s of subscriptions) s.dispose();
    });
  }

  private send(entry: Panel, message: ToPage): void {
    void entry.panel.webview.postMessage(message);
  }

  private post(entry: Panel): void {
    if (!entry.ready) return;
    const state = this.ws.stateFor(entry.document.uri);
    const view = state === undefined ? undefined : buildState(this.ws, state, entry.document.uri.fsPath, entry.panel.webview);
    if (view === undefined) {
      this.send(entry, { type: "missing", message: "This file isn't part of a spec in this workspace: it has to be in a .spec folder beside an index.json." });
      return;
    }
    this.send(entry, view);
  }

  private flushReveal(entry: Panel): void {
    if (!entry.ready || entry.reveal === undefined) return;
    this.send(entry, { type: "reveal", at: entry.reveal });
    entry.reveal = undefined;
  }

  private async receive(entry: Panel, raw: unknown): Promise<void> {
    const parsed = ToExtension.safeParse(raw);
    if (!parsed.success) return;
    const message = parsed.data;
    switch (message.type) {
      case "ready":
        entry.ready = true;
        this.log.appendLine(`Spec editor: ${vscode.workspace.asRelativePath(entry.document.uri, false)}`);
        this.post(entry);
        this.flushReveal(entry);
        return;
      case "edit": {
        const document = entry.document;
        const text = document.getText();
        const state = this.ws.stateFor(document.uri);
        const result = applyOp(text, message.op, { today: today(), ids: new Set(state?.spec.entries.keys() ?? []) });
        if ("error" in result) {
          this.log.appendLine(`Spec editor: refused ${message.op.op}: ${result.error}`);
          this.send(entry, { type: "error", message: result.error });
          return;
        }
        if (result.text === text) return;
        const change = diffRange(text, result.text);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(document.positionAt(change.start), document.positionAt(change.end)), change.text);
        if (!(await vscode.workspace.applyEdit(edit))) this.send(entry, { type: "error", message: "VS Code didn't take the edit." });
        return;
      }
      case "open":
        await this.open(message.file, entryAnchor(message.entryId));
        return;
      case "openCode":
        await vscode.window.showTextDocument(vscode.Uri.file(message.file), {
          selection: new vscode.Range(message.line, message.character, message.line, message.character),
          viewColumn: vscode.ViewColumn.Beside,
        });
        return;
      case "showJson": {
        const state = this.ws.stateFor(entry.document.uri);
        const target = message.entryId === undefined ? undefined : state?.spec.entries.get(message.entryId);
        await vscode.window.showTextDocument(entry.document, {
          viewColumn: vscode.ViewColumn.Beside,
          selection: target === undefined ? undefined : toRange(target.span),
        });
        return;
      }
      case "copy":
        await vscode.env.clipboard.writeText(message.text);
        vscode.window.setStatusBarMessage(`Copied ${message.text}`, 2000);
        return;
    }
  }

  private html(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString("base64");
    const script = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "editor.js"));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "media", "editor.css"));
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
    ].join("; ");
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link href="${style.toString()}" rel="stylesheet">
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}" type="module" src="${script.toString()}"></script>
</body>
</html>`;
  }
}

/** The file of the spec editor in front, if one is. */
export function activeSpecEditorFile(): vscode.Uri | undefined {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  return input instanceof vscode.TabInputCustom && input.viewType === VIEW_TYPE ? input.uri : undefined;
}
