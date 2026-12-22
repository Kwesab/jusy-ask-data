import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./global.css";
import { reloadForNewDeploy } from "./utils/lazy-with-reload";

// A file this page needs was removed by a newer deploy: reload once.
window.addEventListener("vite:preloadError", (event) => {
  if (reloadForNewDeploy()) event.preventDefault();
});

createRoot(document.getElementById("root")!).render(<App />);
