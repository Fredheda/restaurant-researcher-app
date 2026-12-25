import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    include: ["app/**/*.test.{ts,tsx}"],
    setupFiles: ["./vitest.setup.ts"],
    // It imports a .css file, which Node cannot load without Vite.
    server: { deps: { inline: ["@copilotkit/react-core"] } },
  },
});
