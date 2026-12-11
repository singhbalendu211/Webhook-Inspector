import { useState } from "react";
import Header from "./components/Header";
import Dashboard from "./components/Dashboard";

function App() {
  const [isLive, setIsLive] = useState(false);

  return (
    <div className="app-shell">
      <Header
        title="Webhook Inspector"
        subtitle="Monitor, inspect, and debug your incoming webhooks in real time."
        isLive={isLive}
      />
      <Dashboard onSocketStatusChange={setIsLive} />
    </div>
  );
}

export default App;
