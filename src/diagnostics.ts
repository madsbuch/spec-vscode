// What's wrong, in the Problems panel: in the spec, what its checks would
// fail on; in the code, citations of ids the spec doesn't have, or no longer
// holds to.
import * as vscode from "vscode";
import { toRange } from "./describe";
import { deprecationOf, waiverOf } from "./model/spec";
import type { SpecWorkspace } from "./workspace";

const SOURCE = "spec";

export function startDiagnostics(ws: SpecWorkspace): vscode.Disposable {
  const collection = vscode.languages.createDiagnosticCollection(SOURCE);

  const update = (): void => {
    const byFile = new Map<string, vscode.Diagnostic[]>();
    const add = (file: string, diagnostic: vscode.Diagnostic): void => {
      diagnostic.source = SOURCE;
      const list = byFile.get(file);
      if (list === undefined) byFile.set(file, [diagnostic]);
      else list.push(diagnostic);
    };

    for (const state of ws.all) {
      for (const problem of state.spec.problems) {
        const severity = problem.severity === "error" ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning;
        add(problem.span.file, new vscode.Diagnostic(toRange(problem.span), problem.message, severity));
      }
      for (const [file, citations] of state.files) {
        for (const c of citations) {
          const range = new vscode.Range(c.line, c.start, c.line, c.end);
          const entry = state.spec.entries.get(c.id);
          if (entry === undefined) {
            add(file, new vscode.Diagnostic(range, `${c.id} isn't in the spec.`, vscode.DiagnosticSeverity.Error));
            continue;
          }
          if (entry.kind !== "requirement") {
            add(file, new vscode.Diagnostic(range, `${c.id} is a ${entry.kind === "story" ? "user story" : "value"}; code cites requirements.`, vscode.DiagnosticSeverity.Warning));
          }
          const deprecation = deprecationOf(entry);
          if (deprecation !== undefined) {
            const d = new vscode.Diagnostic(range, `${c.id} is deprecated: ${deprecation.reason}`, vscode.DiagnosticSeverity.Warning);
            d.tags = [vscode.DiagnosticTag.Deprecated];
            add(file, d);
          }
          const waiver = waiverOf(state.spec, entry);
          if (waiver !== undefined) {
            add(file, new vscode.Diagnostic(range, `${c.id} is waived in this product: ${waiver.reason ?? "no reason given"}`, vscode.DiagnosticSeverity.Warning));
          }
          const current = entry.kind === "requirement" ? (entry.requirement.version ?? 1) : undefined;
          if (c.version !== undefined && current !== undefined && c.version !== current) {
            add(file, new vscode.Diagnostic(range, `This cites version ${c.version} of ${c.id}; it is at version ${current} now.`, vscode.DiagnosticSeverity.Warning));
          }
        }
      }
    }

    collection.clear();
    for (const [file, diagnostics] of byFile) collection.set(vscode.Uri.file(file), diagnostics);
  };

  update();
  return vscode.Disposable.from(collection, ws.onDidChange(update));
}
