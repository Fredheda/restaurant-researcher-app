# restaurant-researcher-app

A web interface for the `restaurant-researcher` skill: research a venue by chatting, and compare the results side by side on a card board.

**Status:** The code is public. The deployed app is behind sign-in and not publicly accessible.

<!-- screenshot -->

## What it does

- **Research by chat.** Ask about a restaurant in the chat. The research agent answers in the panel, with a line for each search it ran. The chat is a column on the right on wide screens and a bottom sheet on phones.
- **Card board.** Each place appears as a photo-led card with its Google rating, hygiene rating, price tier, opening status, a one-line reason it suits you, the route summary and a fit score out of 10. A card still being researched shows placeholder lines.
- **Detail view.** Open a card to see the full picture: review quotes (positive and negative), the whole menu with dishes that match your taste marked, the reasoning behind the fit score and any misses, and the journey from Canary Wharf as a left-to-right strip with each leg's line and minutes. A saved or rated place shows when its Google data was fetched and has a Refresh button. Google data is marked "Google Maps", and card photos name their author.
- **Ratings.** After a visit, give 1 to 5 stars to the place and to each dish and cocktail, with a note. Only you see them. The "Been" tab lists every place you rated, and your stars show on its card everywhere. Opening a place shows all your visits, to edit or delete. Rating a place takes it off "Want to try", with a button to keep it there.
- **Compare.** Select two to four cards and compare taste fit, price, rating and journey time in one table.

The chat calls the research agent (`/api/copilotkit`); the header search, the save buttons and the ratings call the api (`/api/searches`, `/api/bookmarks`, `/api/visits`). The agent puts the places it finds on the board and can open a place's details.

## How it works

```mermaid
flowchart LR
    U[Browser] -->|Entra sign-in| EA[Easy Auth]
    EA --> A[Next.js app<br/>Azure Container Apps]
    A --> B[Card board and<br/>detail / compare views]
    A --> C[Chat panel]
    C --> S[/CopilotKit runtime route/]
    S --> F[Agent app]
    A --> H[Header search]
    H --> P[/api proxy to the api app/]
```

The app is a single Next.js page. The header search posts the query to `/api/searches` through a narrow proxy and shows the places the api returns; the field's × button or Esc clears them. The board opens on the saved places, or on a search prompt when there are none. Each card and the detail view have a Save button, and the saved places are listed on the board's "Want to try" tab (`/api/bookmarks`). Visits load beside them (`/api/visits`); the cards of the "Been" tab load when it is first opened (`/api/visits/places`). The detail view's Refresh button calls `/api/bookmarks/refresh`, the only call that fetches a saved or rated place from Google again. The chat sends each message through the CopilotKit runtime route (`/api/copilotkit`) to the agent app and streams the answer into the panel; the agent can call two tools of the page (`frontend/app/board-tools.ts`): `show_places` loads a search it ran (`GET /api/searches/{id}`) onto the board, `open_place` opens a place the page already has; when a run fails or the session has expired it shows one fixed line. A reload starts a new conversation. Selecting cards enables the compare view. A typed `PlaceResult` model (overview; optional menu, taste fit and journey, which cards hide when absent) is the contract of the cards the backend builds.

The app runs on Azure Container Apps behind Microsoft Entra Easy Auth: only approved users can reach it, and it scales to zero when idle.

## Tech stack

- **Next.js 16 and React 19:** the app and its UI components.
- **Tailwind CSS 4:** styling.
- **TypeScript:** typed place model shared by the board, cards and views.
- **Vitest and Testing Library:** component and logic tests.
- **Docker and Azure Container Apps:** hosting, with a shared container registry and managed-identity image pulls.
- **Bicep:** infrastructure as code.
- **Microsoft Entra Easy Auth:** sign-in and per-user approval.
- **GitHub Actions:** tests, lint, type-check and build on every pull request.

## Repository layout

- `frontend/`: the Next.js app and its tests.
- `infra/`: Bicep template and deploy script.
- `scripts/`: build, deploy and access-management scripts.

## More

- [Run it locally](docs/development.md)
- [Deployment](deployment/)
