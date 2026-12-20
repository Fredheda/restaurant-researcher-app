const STARS = [1, 2, 3, 4, 5];

const starsLabel = (n: number) => (n === 1 ? "1 star" : `${n} stars`);

export function Stars({ value }: { value: number }) {
  return (
    <span role="img" aria-label={`${value} of 5 stars`} className="whitespace-nowrap text-forest">
      {"★".repeat(value)}
      <span className="text-muted">{"☆".repeat(5 - value)}</span>
    </span>
  );
}

/** One to five stars. Pressing the selected star clears it. */
export function StarInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex flex-shrink-0"
      onKeyDown={(event) => {
        const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
        const radios = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")];
        const at = radios.indexOf(event.target as HTMLElement);
        if (!step || at === -1) return;
        event.preventDefault();
        const next = (at + step + STARS.length) % STARS.length;
        radios[next].focus();
        onChange(STARS[next]);
      }}
    >
      {STARS.map((n) => {
        const filled = value !== null && n <= value;
        return (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={starsLabel(n)}
            tabIndex={n === (value ?? 1) ? 0 : -1}
            onClick={() => onChange(value === n ? null : n)}
            className={`flex h-11 w-9 items-center justify-center text-2xl leading-none ${
              filled ? "text-forest" : "text-muted"
            }`}
          >
            {filled ? "★" : "☆"}
          </button>
        );
      })}
    </div>
  );
}
