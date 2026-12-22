import { createRoot } from "react-dom/client";
import { Pet } from "./Pet";
import { SessionGate } from "./components/SessionGate";
import "./pet.css";

createRoot(document.getElementById("root")!).render(
  <SessionGate>
    <Pet />
  </SessionGate>
);
