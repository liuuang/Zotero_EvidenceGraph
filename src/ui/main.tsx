import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "./workbench.css";
import { App } from "./App";

import { call } from "./api";
import { parseSettings } from "../domain/settings";
import { configureLanguage } from "./l10n";

async function start() {
  const [raw, hostLocale] = await Promise.all([
    call("getUiState", { key: "settings" }).catch(() => null),
    call("getUiState", { key: "hostLocale" }).catch(() => null),
  ]);
  configureLanguage(parseSettings(raw).language, hostLocale ?? undefined);
  createRoot(document.getElementById("root")!).render(<App />);
}
void start();
