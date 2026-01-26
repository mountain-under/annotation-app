import { Routes, Route, Link } from "react-router-dom";
import Home from "./pages/Home";
import Single from "./pages/Single";
import Batch from "./pages/Batch";

export default function App() {
  return (
    <div style={{ padding: 16 }}>
      <header style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 12 }}>
        <Link to="/">Home</Link>
        <Link to="/single">Single</Link>
        <Link to="/batch">Batch</Link>
      </header>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/single" element={<Single />} />
        <Route path="/batch" element={<Batch />} />
      </Routes>
    </div>
  );
}
