// The spec editor's page. It shows what the extension sends and asks the
// extension to make each edit; it never writes the file itself.
import { createRoot } from "react-dom/client";
import { App } from "./App";

const root = document.getElementById("root");
if (root !== null) createRoot(root).render(<App />);
