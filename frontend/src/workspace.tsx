import {createRoot} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {Research} from "./research";
import {Operations} from "./operations";
import {SelectionReview} from "./selection-review";
import {startupHealth} from "./api";
import {StrategyBuilder} from "./strategy-builder";
import {JointPeriod} from "./joint-period";
import {JointForward} from "./joint-forward";
import {RunDirectory} from "./run-directory";
import {Wallets} from "./wallets";
import "./style.css";

const element = document.getElementById("research") ?? document.getElementById("operations") ?? document.getElementById("selection-review") ?? document.getElementById("wallets") ?? document.getElementById("run-directory");
const client = new QueryClient({defaultOptions:{queries:{retry:false, refetchOnWindowFocus:false}}});
if (element) {
  const page = element.id === "research" ? <Research/> : element.id === "operations" ? <Operations state={startupHealth()}/> : element.id === "wallets" ? <Wallets/> : element.id === "run-directory" ? <RunDirectory/> : <SelectionReview/>;
  createRoot(element).render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
}

const period = document.getElementById("joint-period");
if (period) createRoot(period).render(<QueryClientProvider client={client}><JointPeriod/></QueryClientProvider>);

const joint = document.getElementById("joint-forward");
if (joint) createRoot(joint).render(<QueryClientProvider client={client}><JointForward/></QueryClientProvider>);

const builder = document.getElementById("strategy-builder");
if (builder) createRoot(builder).render(<QueryClientProvider client={client}><StrategyBuilder/></QueryClientProvider>);
