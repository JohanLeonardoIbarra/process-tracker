import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import App from "./App";
import { LogsWindowApp } from "./components/LogsWindowApp";
import "./styles/globals.css";

function isLogsWindow(): boolean {
  const params = new URLSearchParams(window.location.search);
  if (params.get("window") === "logs") {
    return true;
  }
  try {
    return getCurrentWebviewWindow().label === "logs";
  } catch {
    return false;
  }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isLogsWindow() ? <LogsWindowApp /> : <App />}
  </React.StrictMode>
);
