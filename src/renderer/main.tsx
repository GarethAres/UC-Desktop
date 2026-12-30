import { BrowserGate } from "./BrowserGate";
/** Mount the production workbench; use preload in Electron and authenticate the loopback connection in a browser. */
import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./style.css";
createRoot(document.getElementById("root")!).render(
  location.protocol === "file:" ? <App /> : <BrowserGate />,
);
