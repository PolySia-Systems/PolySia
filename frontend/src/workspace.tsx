import {createRoot} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {Operations} from "./operations";
import {SelectionReview} from "./selection-review";
import {startupHealth} from "./api";
import {WalletLookup} from "./wallet-lookup";
import "./wallet-positions";
import "./style.css";

const element = document.getElementById("operations") ?? document.getElementById("selection-review");
if (element) {
  const page = element.id === "operations" ? <Operations state={startupHealth()}/> : <SelectionReview/>;
  const client = new QueryClient({defaultOptions:{queries:{retry:false, refetchOnWindowFocus:false}}});
  createRoot(element).render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
}

function enhanceWalletLookup() {
  const host = document.getElementById("wallet-lookup-content");
  const disclosure = host?.closest("details");
  // Keep the working classic form when someone has already started interacting.
  if (!host || disclosure?.open || host.querySelector<HTMLInputElement>("input")?.value) return;
  const client = new QueryClient();
  createRoot(host).render(<QueryClientProvider client={client}><WalletLookup/></QueryClientProvider>);
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",enhanceWalletLookup,{once:true});
else enhanceWalletLookup();
