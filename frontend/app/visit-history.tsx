import { useState } from "react";
import { LoadState } from "./board";
import type { LoadStatus } from "./bookmarks";
import { Question } from "./modal";
import { Stars } from "./stars";
import { ASPECTS, dayLabel, type Visit } from "./visits";

export type VisitActions = {
  onEdit: (visit: Visit) => void;
  onDelete: (visit: Visit) => Promise<void>;
  onRetry: () => void;
};

function Line({ name, stars }: { name: string; stars: number | null }) {
  return (
    <li className="flex items-baseline justify-between gap-3 py-1">
      <span className="min-w-0 break-words">{name}</span>
      {stars === null ? (
        <span className="flex-shrink-0">no stars</span>
      ) : (
        <Stars value={stars} />
      )}
    </li>
  );
}

function VisitEntry({
  visit,
  onEdit,
  onDelete,
}: {
  visit: Visit;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const day = dayLabel(visit.visitedOn);
  const aspects = ASPECTS.filter(({ key }) => visit[key] !== null);
  return (
    <li className="border-t border-hairline py-3 text-sm text-ink">
      <div className="flex items-center justify-between gap-3">
        <h4 className="font-semibold">{day}</h4>
        <div className="flex flex-shrink-0 gap-2 text-xs font-semibold">
          {[
            { text: "Edit", act: onEdit },
            { text: "Delete", act: onDelete },
          ].map(({ text, act }) => (
            <button
              key={text}
              type="button"
              aria-label={`${text} visit on ${day}`}
              onClick={act}
              className="rounded-sm border border-hairline px-3 py-1.5"
            >
              {text}
            </button>
          ))}
        </div>
      </div>
      <ul className="mt-1">
        {aspects.map(({ key, label }) => (
          <Line key={key} name={label} stars={visit[key]} />
        ))}
      </ul>
      {(["dish", "cocktail"] as const).map((kind) => {
        const items = visit.items.filter((item) => item.kind === kind);
        if (items.length === 0) return null;
        return (
          <div key={kind} className="mt-1">
            <h5 className="text-xs text-muted">{kind === "dish" ? "Dishes" : "Cocktails"}</h5>
            <ul>
              {items.map((item, index) => (
                <Line key={index} name={item.name} stars={item.stars} />
              ))}
            </ul>
          </div>
        );
      })}
      {visit.note && <p className="mt-1 break-words whitespace-pre-line italic">{visit.note}</p>}
    </li>
  );
}

export function VisitHistory({
  visits,
  status,
  onRate,
  onEdit,
  onDelete,
  onRetry,
}: { visits: Visit[]; status: LoadStatus; onRate: () => void } & VisitActions) {
  const [asked, setAsked] = useState<Visit | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");

  function ask(visit: Visit | null) {
    setState("idle");
    setAsked(visit);
  }

  async function remove(visit: Visit) {
    setState("busy");
    try {
      await onDelete(visit);
      setAsked(null);
    } catch {
      setState("failed");
    }
  }

  return (
    <section className="min-w-0 rounded-lg border border-hairline p-4 md:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <h3 className="text-xs text-muted">Your visits</h3>
        <button
          type="button"
          onClick={onRate}
          className="rounded-sm bg-ink px-4 py-2 text-sm font-semibold text-paper"
        >
          {visits.length > 0 ? "Rate another visit" : "Rate a visit"}
        </button>
      </div>
      {status !== "loaded" ? (
        <LoadState status={status} what="visits" onRetry={onRetry} />
      ) : visits.length === 0 ? (
        <p className="text-sm text-muted">No visits yet.</p>
      ) : (
        <ul>
          {visits.map((visit) => (
            <VisitEntry
              key={visit.id}
              visit={visit}
              onEdit={() => onEdit(visit)}
              onDelete={() => ask(visit)}
            />
          ))}
        </ul>
      )}
      {asked && (
        <Question
          text="Delete this visit? This cannot be undone."
          keep="Cancel"
          act={state === "busy" ? "Deleting…" : "Delete"}
          busy={state === "busy"}
          error={state === "failed" ? "Could not delete your visit. Try again." : null}
          onKeep={() => ask(null)}
          onAct={() => void remove(asked)}
        />
      )}
    </section>
  );
}
