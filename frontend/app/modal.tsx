"use client";

import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

// Only the last opened one answers the keyboard.
const openModals: HTMLElement[] = [];
const CONTROLS =
  "a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled)";

export function Modal({
  label,
  role = "dialog",
  testId,
  panelClass,
  onClose,
  notice,
  children,
}: {
  label: string;
  role?: "dialog" | "alertdialog";
  testId?: string;
  panelClass: string;
  onClose: () => void;
  /** Shown outside the panel, but reachable by keyboard while this is open. */
  notice?: ReactNode;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement);

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const modal = root.current;
    if (!modal || openModals.at(-1) !== modal || event.defaultPrevented) return;
    if (event.key === "Escape" && !event.isComposing) {
      event.preventDefault();
      onClose();
    }
    if (event.key !== "Tab") return;
    const stops = [...modal.querySelectorAll<HTMLElement>(CONTROLS)].filter((el) => el.tabIndex >= 0);
    const active = document.activeElement;
    const edge = event.shiftKey ? stops[0] : stops.at(-1);
    const outside = !modal.contains(active);
    if (outside || active === edge || (event.shiftKey && active?.matches("[data-panel]"))) {
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
    }
  });

  useEffect(() => {
    const modal = root.current;
    if (!modal) return;
    openModals.push(modal);
    if (!modal.contains(document.activeElement)) {
      modal.querySelector<HTMLElement>("[data-panel]")?.focus();
    }
    const listen = (event: KeyboardEvent) => onKey(event);
    document.addEventListener("keydown", listen);
    return () => {
      document.removeEventListener("keydown", listen);
      openModals.splice(openModals.indexOf(modal), 1);
      // The opener is gone when its card left the list or its visit was deleted.
      const back = opener?.isConnected
        ? opener
        : (openModals.at(-1)?.querySelector("[data-panel]") ??
          document.querySelector('[role="tab"][aria-selected="true"]'));
      if (back instanceof HTMLElement) back.focus();
    };
  }, [opener]);

  return (
    <div
      ref={root}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-3 sm:p-4"
      // A press outside would otherwise move the focus to the page behind.
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) event.preventDefault();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role={role}
        aria-modal="true"
        aria-label={label}
        data-testid={testId}
        data-panel
        tabIndex={-1}
        className={`max-h-[90dvh] w-full overflow-y-auto rounded-lg outline-none ${panelClass}`}
      >
        {children}
      </div>
      {notice}
    </div>
  );
}

/** A question over another modal; the safe answer has the focus. */
export function Question({
  text,
  keep,
  act,
  onKeep,
  onAct,
  busy = false,
  error,
}: {
  text: string;
  keep: string;
  act: string;
  onKeep: () => void;
  onAct: () => void;
  /** Locks the question until the action has succeeded or failed. */
  busy?: boolean;
  error?: string | null;
}) {
  const close = () => {
    if (!busy) onKeep();
  };
  return (
    <Modal role="alertdialog" label={text} onClose={close} panelClass="max-w-sm bg-surface p-4">
      <p className="text-sm text-ink">{text}</p>
      <p role="status" className="sr-only">
        {busy && act}
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-warn">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-2 text-sm font-semibold">
        <button
          type="button"
          autoFocus
          aria-disabled={busy}
          onClick={close}
          className="rounded-sm border border-hairline px-4 py-2 text-ink aria-disabled:opacity-40"
        >
          {keep}
        </button>
        <button
          type="button"
          aria-disabled={busy}
          onClick={() => {
            if (!busy) onAct();
          }}
          className="rounded-sm bg-warn px-4 py-2 text-surface aria-disabled:opacity-60"
        >
          {act}
        </button>
      </div>
    </Modal>
  );
}
