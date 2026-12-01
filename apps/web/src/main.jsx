import React from "react";
import { createRoot } from "react-dom/client";
import PortalApp from "./PortalApp.jsx";
import { ToastProvider, applyTheme, readTheme } from "./ui.jsx";
import "@fontsource-variable/plus-jakarta-sans";
import "./style.css";
applyTheme(readTheme());
createRoot(document.getElementById("root")).render(
  <ToastProvider>
    <PortalApp />
  </ToastProvider>,
);
