import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.jsx";
import StudyApp from "./study/StudyApp.jsx";

const params = new URLSearchParams(window.location.search);
const view = params.get("study") === "1"
  ? <StudyApp participantValue={params.get("p")} />
  : <App />;

createRoot(document.getElementById("root")).render(
  <StrictMode>
    {view}
  </StrictMode>
);
