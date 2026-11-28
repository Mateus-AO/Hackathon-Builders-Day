import { BridgeCheckButton } from "./bridge-check";
import { KoeApp } from "./koe/koe-app";

export default function Home() {
  return (
    <>
      <KoeApp />
      <details className="koe-dev">
        <summary>Diagnóstico da ponte do agente</summary>
        <BridgeCheckButton />
      </details>
    </>
  );
}
