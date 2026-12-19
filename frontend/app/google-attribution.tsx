import type { ReactNode } from "react";
import type { PlaceResult } from "./types";

function linked(href: string | null | undefined, text: ReactNode) {
  if (!href) return text;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="relative z-10 underline">
      {text}
    </a>
  );
}

export function GoogleAttribution({
  credit,
  className,
}: {
  credit?: PlaceResult["photoCredit"];
  className: string;
}) {
  return (
    <p className={`text-xs font-normal break-words text-[#5e5e5e] ${className}`}>
      {credit?.author && (
        <>
          Photo: {linked(credit.authorUrl, credit.author)}
          {" · "}
        </>
      )}
      {linked(
        credit?.mapsUrl,
        <span translate="no" className="whitespace-nowrap">
          Google Maps
        </span>,
      )}
    </p>
  );
}
