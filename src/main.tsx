import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { SessionGate } from "./components/SessionGate";
import { initPerfMode } from "./perfMode";
import { initUiFont } from "./uiFont";

initUiFont();
initPerfMode();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <SessionGate>
      <App />
    </SessionGate>
  </React.StrictMode>,
);
