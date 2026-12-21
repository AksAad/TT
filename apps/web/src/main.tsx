import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@fontsource-variable/geist/index.css";
import "./styles.css";

import "./materials.css";
import { initializeWorkspaceAppearance } from "./theme";

initializeWorkspaceAppearance();

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Root element #root not found");

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
