import React from "react";
import ReactDOM from "react-dom/client";
// Базовые стили подключаются раньше App: App добавляет extra.css и tou.css,
// которые должны идти после них (тёмно-синяя боковая панель и цвета университета).
import "./styles.css";
import "./workspace.css";
import App from "./App";
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
