import { useNostrPCStore } from "./state/useNostrPCStore";
import { LoginScreen } from "./applications/explorer/LoginScreen";
import { Desktop } from "./desktop/Desktop";

export function App() {
  const vault = useNostrPCStore((s) => s.vault);
  return vault ? <Desktop /> : <LoginScreen />;
}
