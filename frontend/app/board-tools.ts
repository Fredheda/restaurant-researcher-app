import { flushSync } from "react-dom";
import { useFrontendTool } from "@copilotkit/react-core/v2";
import { z } from "zod";
import { BOARD_TOOLS } from "./chat-model";
import { loadSearch } from "./search-bar";
import type { PlaceResult } from "./types";

export type BoardActions = {
  placeIds: string[];
  onShowPlaces: (places: PlaceResult[]) => void;
  onOpenPlace: (id: string) => void;
};

// A handler answers a failure in words: a thrown error would end the agent's turn.
export function useBoardTools({ placeIds, onShowPlaces, onOpenPlace }: BoardActions) {
  useFrontendTool({
    name: BOARD_TOOLS.show,
    description: "Put the results of a search on the board.",
    parameters: z.object({ search_id: z.string() }),
    handler: async ({ search_id }) => {
      let places: PlaceResult[];
      try {
        places = await loadSearch(search_id);
      } catch {
        return "The board could not be updated. Name the top places in your answer and suggest the search bar.";
      }
      // An open_place in the same answer must already find these places.
      flushSync(() => onShowPlaces(places));
      return "The board shows the results.";
    },
  });

  useFrontendTool(
    {
      name: BOARD_TOOLS.open,
      description: "Open one place's details.",
      parameters: z.object({ place_id: z.string() }),
      handler: async ({ place_id }) => {
        if (!placeIds.includes(place_id)) {
          return "That place is not on the board. Call show_places with the search that found it, then open_place again.";
        }
        onOpenPlace(place_id);
        return "The details are open.";
      },
    },
    [placeIds],
  );
}
