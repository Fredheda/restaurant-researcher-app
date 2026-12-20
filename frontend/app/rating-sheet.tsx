"use client";

import { useState } from "react";
import { GoogleAttribution } from "./google-attribution";
import { Modal, Question } from "./modal";
import { StarInput } from "./stars";
import {
  ASPECTS,
  localDay,
  UnknownPlace,
  VisitGone,
  type Visit,
  type VisitItem,
} from "./visits";

const MAX_LINES = 40;
const MAX_NAME = 200;
const MAX_NOTE = 2_000;

const PROBLEMS = {
  failed: "Could not save your visit.",
  unknown: "This place is not stored yet. Try again in a moment.",
  deleted: "This visit was deleted.",
};
type Problem = keyof typeof PROBLEMS;

function problemOf(error: unknown): Problem {
  if (error instanceof VisitGone) return "deleted";
  return error instanceof UnknownPlace ? "unknown" : "failed";
}

type Line = VisitItem & { key: number };

const KINDS = [
  { kind: "dish", title: "Dishes", add: "Add a dish" },
  { kind: "cocktail", title: "Cocktails", add: "Add a cocktail" },
] as const;

function startLines(visit: Visit, isNew: boolean): Line[] {
  const start: VisitItem[] = isNew ? [{ kind: "dish", name: "", stars: null }] : visit.items;
  return start.map((item, key) => ({ ...item, key }));
}

/** The visit to store: dishes first, text trimmed, empty lines dropped. */
function toVisit(draft: Visit, lines: Line[]): Visit {
  const items = KINDS.flatMap(({ kind }) => lines.filter((line) => line.kind === kind))
    .map(({ kind, name, stars }) => ({ kind, name: name.trim(), stars }))
    .filter((item) => item.name !== "" || item.stars !== null);
  return { ...draft, note: draft.note?.trim() || null, items };
}

export function RatingSheet({
  placeName,
  fromGoogle = false,
  visit,
  isNew,
  onSave,
  onClose,
}: {
  placeName: string;
  fromGoogle?: boolean;
  visit: Visit;
  isNew: boolean;
  /** Rejects when the visit was not saved. The form is locked until it settles. */
  onSave: (visit: Visit) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(visit);
  const [lines, setLines] = useState(() => startLines(visit, isNew));
  const [untouched] = useState(() => JSON.stringify(toVisit(visit, startLines(visit, isNew))));
  const [state, setState] = useState<"idle" | "saving" | Problem>("idle");
  const [asking, setAsking] = useState(false);

  const edited = toVisit(draft, lines);
  const changed = JSON.stringify(edited) !== untouched;
  const saving = state === "saving";
  const problem = state === "idle" || state === "saving" ? null : state;

  const hint =
    draft.visitedOn === ""
      ? "Enter the date of your visit."
      : draft.visitedOn > localDay()
        ? "The date cannot be in the future."
        : edited.items.some((item) => item.name === "")
          ? "Give every line with stars a name."
          : null;

  function setLine(next: Line) {
    setLines((prev) => prev.map((line) => (line.key === next.key ? next : line)));
  }

  function addLine(kind: Line["kind"]) {
    setLines((prev) => [
      ...prev,
      { kind, name: "", stars: null, key: Math.max(-1, ...prev.map((line) => line.key)) + 1 },
    ]);
  }

  async function save() {
    if (saving) return;
    setState("saving");
    try {
      await onSave(edited);
    } catch (error) {
      setState(problemOf(error));
    }
  }

  function close() {
    if (saving) return;
    if (changed) setAsking(true);
    else onClose();
  }

  const box = "rounded-lg border border-hairline bg-surface p-3";
  return (
    <Modal
      label={isNew ? `Rate ${placeName}` : `Edit your visit to ${placeName}`}
      onClose={close}
      panelClass="max-w-xl bg-paper p-3 sm:p-4"
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-xl font-semibold break-words text-ink">{placeName}</h2>
          {fromGoogle && <GoogleAttribution className="mt-1" />}
        </div>
        <button
          type="button"
          aria-label="Close"
          aria-disabled={saving}
          onClick={close}
          className="px-2 text-muted aria-disabled:opacity-40"
        >
          ✕
        </button>
      </div>

      <fieldset disabled={saving} className="flex min-w-0 flex-col gap-3 disabled:opacity-70">
        <label className={`${box} flex items-center justify-between gap-3 text-sm font-semibold`}>
          Date
          <input
            type="date"
            value={draft.visitedOn}
            max={localDay()}
            onChange={(e) => setDraft((d) => ({ ...d, visitedOn: e.target.value }))}
            className="min-w-0 rounded-sm border border-hairline px-2 py-1.5 font-normal"
          />
        </label>

        <div className={box}>
          <h3 className="text-sm font-semibold">The place</h3>
          {ASPECTS.map(({ key, label }) => (
            <div
              key={key}
              className="flex items-center justify-between gap-2 border-b border-hairline py-1 text-sm last:border-0"
            >
              <span className="min-w-0">{label}</span>
              <StarInput
                label={label}
                value={draft[key]}
                onChange={(stars) => setDraft((d) => ({ ...d, [key]: stars }))}
              />
            </div>
          ))}
        </div>

        {KINDS.map(({ kind, title, add }) => (
          <div key={kind} className={box}>
            <h3 className="text-sm font-semibold">{title}</h3>
            {lines
              .filter((line) => line.kind === kind)
              .map((line, index) => (
                <div
                  key={line.key}
                  className="flex flex-wrap items-center justify-between gap-x-2 border-b border-hairline py-1.5"
                >
                  <input
                    aria-label={`Name of ${kind} ${index + 1}`}
                    placeholder="Name"
                    value={line.name}
                    maxLength={MAX_NAME}
                    onChange={(e) => setLine({ ...line, name: e.target.value })}
                    className="min-w-0 flex-[1_1_12rem] rounded-sm border border-hairline px-2 py-1.5 text-sm"
                  />
                  <StarInput
                    label={`Stars for ${line.name.trim() || `${kind} ${index + 1}`}`}
                    value={line.stars}
                    onChange={(stars) => setLine({ ...line, stars })}
                  />
                </div>
              ))}
            {lines.length < MAX_LINES ? (
              <button
                type="button"
                onClick={() => addLine(kind)}
                className="mt-1 py-1 text-sm text-ink underline"
              >
                {add}
              </button>
            ) : (
              <p className="mt-2 text-xs text-ink">{MAX_LINES} lines is the most a visit can have.</p>
            )}
          </div>
        ))}

        <label className={`${box} text-sm font-semibold`}>
          Note <span className="font-normal text-muted">(optional)</span>
          <textarea
            value={draft.note ?? ""}
            maxLength={MAX_NOTE}
            onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
            className="mt-1 min-h-[3.5rem] w-full rounded-sm border border-hairline p-1.5 font-normal"
          />
        </label>
      </fieldset>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-3 text-sm">
        <p role="status" className="sr-only">
          {saving && "Saving…"}
        </p>
        {problem ? (
          <p role="alert" className="min-w-0 text-warn">
            {PROBLEMS[problem]}
          </p>
        ) : (
          hint && <p className="text-ink">{hint}</p>
        )}
        <button
          type="button"
          disabled={hint !== null || problem === "deleted"}
          aria-disabled={saving}
          onClick={() => void save()}
          className="flex-shrink-0 rounded-sm bg-ink px-4 py-2 font-semibold text-paper disabled:opacity-40 aria-disabled:opacity-60"
        >
          {saving ? "Saving…" : problem && problem !== "deleted" ? "Save again" : "Save visit"}
        </button>
      </div>

      {asking && (
        <Question
          text="Discard what you entered?"
          keep="Keep editing"
          act="Discard"
          onKeep={() => setAsking(false)}
          onAct={onClose}
        />
      )}
    </Modal>
  );
}
