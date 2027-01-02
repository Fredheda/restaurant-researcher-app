"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  CopilotKitCoreRuntimeConnectionStatus,
  useAgent,
  useCopilotKit,
} from "@copilotkit/react-core/v2";
import { useBoardTools, type BoardActions } from "./board-tools";
import { activeToolLine, toChatItems } from "./chat-model";
import { ChatView } from "./chat-view";

const ERROR_LINE =
  "The assistant is unavailable. If this keeps happening your session may have expired: reload the page.";

export function ChatPanel(board: BoardActions) {
  useBoardTools(board);
  const { agent, isReady } = useAgent();
  const { copilotkit } = useCopilotKit();
  const [running, setRunning] = useState(false);
  const [runFailed, setRunFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const unreachable =
    copilotkit.runtimeConnectionStatus === CopilotKitCoreRuntimeConnectionStatus.Error;

  function openSheet() {
    flushSync(() => setOpen(true));
    inputRef.current?.focus();
  }

  async function send(text: string) {
    setRunning(true);
    setRunFailed(false);
    // runAgent resolves on a failed run too; only the subscriber learns of it.
    const errors = copilotkit.subscribe({ onError: () => setRunFailed(true) });
    try {
      agent.addMessage({ id: crypto.randomUUID(), role: "user", content: text });
      await copilotkit.runAgent({ agent });
    } catch {
      setRunFailed(true);
    } finally {
      errors.unsubscribe();
      setRunning(false);
    }
  }

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={openSheet}
          className="fixed right-4 bottom-4 z-30 rounded-full bg-ink px-4 py-2 text-sm font-semibold text-paper md:hidden"
        >
          Open chat
        </button>
      )}
      <aside
        data-testid="chat-sheet"
        data-open={open ? "true" : "false"}
        aria-label="Assistant"
        className={`fixed inset-x-0 bottom-0 z-40 flex h-[65dvh] flex-col rounded-t-2xl border-t border-hairline bg-surface shadow-lg transition-transform md:static md:z-auto md:h-auto md:w-80 md:flex-shrink-0 md:translate-y-0 md:rounded-none md:border-t-0 md:border-l md:shadow-none md:visible ${
          open ? "translate-y-0" : "max-md:invisible max-md:translate-y-full"
        }`}
      >
        <div
          data-testid="chat-handle"
          aria-hidden="true"
          className="absolute top-1.5 left-1/2 h-1 w-10 -translate-x-1/2 rounded-full bg-ink-muted/60 md:hidden"
        />
        <ChatView
          items={toChatItems(agent.messages)}
          ready={isReady}
          running={running}
          activeTool={activeToolLine(agent.messages)}
          error={runFailed || unreachable ? ERROR_LINE : null}
          onSend={send}
          onClose={() => setOpen(false)}
          inputRef={inputRef}
        />
      </aside>
    </>
  );
}
