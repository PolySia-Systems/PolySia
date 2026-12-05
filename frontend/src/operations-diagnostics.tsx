import {useRef, useState} from "react";
import type {Diagnostic} from "./generated/types";
import {Button} from "./components/ui/button";

export function Diagnostics({diagnostic, state, release, environment}: {
  diagnostic?: Diagnostic; state: string; release?: string | null; environment?: string;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [feedback, setFeedback] = useState("");
  const build = diagnostic?.release ?? release;
  const lines = [
    "PolySia · " + state,
    environment && "Environment: " + environment,
    build && /^[a-f0-9]{40}$/.test(build) && "Release: " + build,
    diagnostic ? "Capability: " + diagnostic.scope : "Diagnostic detail unavailable.",
    diagnostic && "Reason: " + diagnostic.reason,
    diagnostic && "Observed (UTC): " + new Date(diagnostic.observed_at).toISOString(),
    diagnostic?.reference && "Reference: " + diagnostic.reference,
    diagnostic?.telemetry && "Telemetry delivery: " + diagnostic.telemetry,
    "Next action: " + (diagnostic?.next_action ?? "Read service health and check local service logs."),
  ].filter(Boolean).join("\n");

  async function copy() {
    try {
      await navigator.clipboard.writeText(lines);
      setFeedback("Copied diagnostics.");
    } catch {
      box.current?.focus();
      box.current?.select();
      setFeedback("Select and copy the diagnostic text.");
    }
  }

  return <details onToggle={() => setFeedback("")}>
    <summary>Review diagnostics</summary>
    <textarea aria-label="Diagnostic text" ref={box} readOnly rows={7}
      value={lines} style={{width: "100%", boxSizing: "border-box"}}/>
    <Button variant="outline" onClick={copy}>Copy diagnostics</Button>
    <p role="status">{feedback}</p>
  </details>;
}

