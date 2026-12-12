import {isSelectionReview} from "./generated/isSelectionReview.cjs";
import type {SelectionReview} from "./generated/types";

import {instant} from "./observed-time";

export function acceptsEvidence(input: unknown, address: string): input is SelectionReview {
  if (!isSelectionReview(input) || input.address !== address) return false;
  const {baseline, current, rank_change: change} = input;
  const saved = instant(input.saved_at);
  const first = instant(baseline.observed_at);
  const later = instant(current?.observed_at ?? null);
  if (saved === null || (baseline.observed_at && first === null) || (current?.observed_at && later === null)) return false;
  if (first !== null && first > saved) return false;
  if (input.status === "missing_evidence") {
    switch (input.reason) {
      case "baseline_scope":
        return input.context === null && first === null && baseline.rank === null && current === null;
      case "baseline_clock":
        return input.context !== null && first === null && baseline.rank === null && current === null;
      case "baseline_rank":
        return input.context !== null && first !== null && baseline.rank === null && current === null;
      default:
        if (!input.context || baseline.rank === null || first === null) return false;
        if (input.reason === "no_standing" || input.reason === "unranked")
          return current?.rank === null && later !== null && later > saved;
        if (input.reason === "current_stale") return current !== null && later !== null;
        if (input.reason === "current_unavailable") return current === null;
        return input.reason === "current_contract" && (current?.rank == null || later !== null);
    }
  }
  if (!input.context || baseline.rank === null || first === null || later === null || !current) return false;
  if (input.status === "waiting") return first <= later && later <= saved && (first !== later || current.rank === baseline.rank);
  if (later <= saved || current.rank === null) return false;
  if (input.status === "unchanged") return current.rank === baseline.rank;
  const distance = current.rank - baseline.rank;
  return change !== null && change.places === Math.abs(distance) &&
    change.direction === (distance < 0 ? "toward_first" : "away_from_first");
}
