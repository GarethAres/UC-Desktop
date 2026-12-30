/** Mount the production workbench; all execution is delegated through preload. */
import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./style.css";
createRoot(document.getElementById("root")!).render(<App />);
