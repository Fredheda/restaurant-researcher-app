import type { PlaceResult } from "./types";
import { HygieneBadge } from "./hygiene-badge";
import { photoStyle, ratingBadge, routeSummary } from "./place-view";
import { GoogleAttribution } from "./google-attribution";
import { Stars } from "./stars";
import { dayLabel, type Visit } from "./visits";

function Shimmer({ width }: { width: string }) {
  return (
    <div
      className="h-2.5 rounded-sm"
      style={{
        width,
        background:
          "linear-gradient(90deg, rgb(128 128 128 / 15%), rgb(128 128 128 / 35%), rgb(128 128 128 / 15%))",
        backgroundSize: "200% 100%",
        animation: "shimmer 1.4s infinite",
      }}
    />
  );
}

export function SaveButton({
  place,
  saved,
  onToggleSave,
  className,
}: {
  place: PlaceResult;
  saved: boolean;
  onToggleSave: (place: PlaceResult) => void;
  className: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={`Save ${place.name} to Want to try`}
      onClick={() => onToggleSave(place)}
      className={`${className} ${saved ? "bg-ink text-paper" : "bg-surface/90 text-ink"}`}
    >
      {saved ? "✓ Save" : "Save"}
    </button>
  );
}

/** The restaurant stars of the latest visit that has them; `visits` is newest first. */
function YouLine({ visits }: { visits: Visit[] }) {
  const stars = visits.find((visit) => visit.restaurant !== null)?.restaurant ?? null;
  const count = visits.length === 1 ? "1 visit" : `${visits.length} visits`;
  return (
    <p
      data-testid="you-line"
      className="flex flex-wrap items-baseline gap-x-2 px-3 pb-2 text-[13px] text-ink"
    >
      <span className="font-bold text-forest">You</span>
      {stars === null ? <span>no stars yet</span> : <Stars value={stars} />}
      <span>
        {count}, last {dayLabel(visits[0].visitedOn)}
      </span>
    </p>
  );
}

export function Card({
  place,
  selected,
  onToggleSelect,
  onOpen,
  saved = false,
  onToggleSave,
  visits = [],
  onRate,
}: {
  place: PlaceResult;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onOpen: (id: string) => void;
  saved?: boolean;
  onToggleSave?: (place: PlaceResult) => void;
  visits?: Visit[];
  onRate?: (place: PlaceResult) => void;
}) {
  const rateText = visits.length > 0 ? "Rate another visit" : "Rate a visit";
  const stars = ratingBadge(place.overview);
  const route = routeSummary(place.journey);

  return (
    <div
      data-testid={`card-${place.id}`}
      className="relative isolate flex min-w-0 flex-col overflow-hidden rounded-lg border border-hairline bg-surface"
    >
      <div className="h-28 flex-shrink-0" style={photoStyle(place)} aria-hidden="true" />
      <label className="absolute top-2 right-2 z-10 flex items-center gap-1 rounded-sm bg-surface/90 px-1.5 py-0.5 text-xs text-ink">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect(place.id)}
          aria-label={`Select ${place.name} to compare`}
        />
        Compare
      </label>

      <button
        type="button"
        onClick={() => onOpen(place.id)}
        className="flex flex-1 flex-col gap-1.5 p-3 text-left after:absolute after:inset-0"
      >
        <span className="font-display text-lg leading-tight font-semibold break-words text-ink">
          {place.name}
        </span>
        <span className="flex flex-wrap items-center gap-1.5 text-xs">
          {stars && (
            <span className="rounded-sm bg-star-bg px-1.5 py-0.5 font-semibold text-star-fg">
              Google <span>{stars}</span>
            </span>
          )}
          <HygieneBadge rating={place.hygieneRating} />
          {place.priceTier && <span className="text-muted">{place.priceTier}</span>}
          {place.overview.openStatus && (
            <span className="text-muted">{place.overview.openStatus}</span>
          )}
        </span>

        {place.enriching ? (
          <span className="flex flex-col gap-1.5 py-0.5">
            <Shimmer width="90%" />
            <Shimmer width="60%" />
          </span>
        ) : (
          place.whyThis && <span className="text-xs text-ink italic">{place.whyThis}</span>
        )}

        {(route || place.enriching || place.tasteFit) && (
          <span className="mt-auto flex items-baseline justify-between gap-2 pt-1 text-xs text-muted">
            <span className="min-w-0 break-words">{route}</span>
            {place.enriching ? (
              <span className="flex-shrink-0">reading menu…</span>
            ) : (
              place.tasteFit && (
                <span className="flex-shrink-0 font-bold text-forest">
                  {`Fit ${place.tasteFit.score.toFixed(1)}`}
                </span>
              )
            )}
          </span>
        )}
      </button>
      {place.source === "google" && (
        <GoogleAttribution credit={place.photoCredit} className="px-3 pb-2" />
      )}
      {visits.length > 0 && <YouLine visits={visits} />}
      {onRate && place.source === "google" && (
        <button
          type="button"
          aria-label={`${rateText} to ${place.name}`}
          onClick={() => onRate(place)}
          className="relative z-10 mx-3 mb-3 self-start rounded-sm border border-hairline bg-surface px-3 py-1.5 text-[13px] font-semibold text-ink"
        >
          {rateText}
        </button>
      )}
      {onToggleSave && (
        <SaveButton
          place={place}
          saved={saved}
          onToggleSave={onToggleSave}
          className="absolute top-2 left-2 rounded-sm px-1.5 py-0.5 text-xs font-semibold"
        />
      )}
    </div>
  );
}
