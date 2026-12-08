import Header from "./components/Header";
import Dashboard from "./components/Dashboard";

function App() {
  return (
    <div className="app-shell">
      <Header
        title="Webhook Inspector"
        subtitle="Monitor, inspect, and debug your incoming webhooks in real time."
      />
      <Dashboard />
    </div>
  );
}

export default App;
