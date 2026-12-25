"use client";

import type { ReactNode } from "react";
import { CopilotKitProvider } from "@copilotkit/react-core/v2";
import { AGENT_ID } from "./agent";

// Without a handler CopilotKit logs the error's text, which must not reach a log.
const ignoreError = () => undefined;

export function Providers({ children }: { children: ReactNode }) {
  return (
    <CopilotKitProvider
      runtimeUrl="/api/copilotkit"
      useSingleEndpoint
      agentId={AGENT_ID}
      enableInspector={false}
      onError={ignoreError}
    >
      {children}
    </CopilotKitProvider>
  );
}
