// The page's line to the extension.
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { Op, ToExtension, ViewState } from "../editor/protocol";

interface VsCodeApi {
  postMessage(message: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

const api = acquireVsCodeApi();

export function send(message: ToExtension): void {
  api.postMessage(message);
}

export const edit = (op: Op): void => {
  send({ type: "edit", op });
};

export const ViewContext = createContext<ViewState | undefined>(undefined);

export function useView(): ViewState {
  const view = useContext(ViewContext);
  if (view === undefined) throw new Error("No view yet.");
  return view;
}

/**
 * Sends an edit, and calls `onDone` once what it changes has changed in the
 * file. A refused edit leaves the form open, with what was typed in it.
 * `key` is what the edit changes.
 */
export function useSubmit(key: string, onDone: () => void): (op: Op) => void {
  const waiting = useRef(false);
  const last = useRef(key);
  useEffect(() => {
    if (key === last.current) return;
    last.current = key;
    if (waiting.current) {
      waiting.current = false;
      onDone();
    }
  }, [key, onDone]);
  return (op: Op) => {
    waiting.current = true;
    edit(op);
  };
}

/** A form that opens on demand and closes once its edit has landed. */
export function useForm(key: string, initialOpen = false, onClosed?: () => void): { open: boolean; setOpen: (open: boolean) => void; submit: (op: Op) => void } {
  const [open, setOpenState] = useState(initialOpen);
  const setOpen = (value: boolean): void => {
    setOpenState(value);
    if (!value) onClosed?.();
  };
  const submit = useSubmit(key, () => {
    setOpen(false);
  });
  return { open, setOpen, submit };
}
