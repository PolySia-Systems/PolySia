import {createRoot} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {Operations} from "./operations";
import {SelectionReview} from "./selection-review";
import {startupHealth} from "./api";
import {RunDirectory} from "./run-directory";
import {Wallets} from "./wallets";
import "./style.css";

const element = document.getElementById("operations") ?? document.getElementById("selection-review") ?? document.getElementById("wallets") ?? document.getElementById("run-directory");
if (element) {
  const page = element.id === "operations" ? <Operations state={startupHealth()}/> : element.id === "wallets" ? <Wallets/> : element.id === "run-directory" ? <RunDirectory/> : <SelectionReview/>;
  const client = new QueryClient({defaultOptions:{queries:{retry:false, refetchOnWindowFocus:false}}});
  createRoot(element).render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
}
