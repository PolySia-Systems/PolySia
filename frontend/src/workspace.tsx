import {createRoot} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {Research} from "./research";
import {Operations} from "./operations";
import {SelectionReview} from "./selection-review";
import {startupHealth} from "./api";
import {StrategyBuilder} from "./strategy-builder";
import {JointPeriod} from "./joint-period";
import {JointForward} from "./joint-forward";
import {RunsWorkspace} from "./runs-workspace";
import {JointReplay} from "./joint-replay";
import {Wallets} from "./wallets";
import "./style.css";

const element = document.querySelector<HTMLElement>("#research,#operations,#selection-review,#wallets,#run-directory,#joint-replay");
const client = new QueryClient({defaultOptions:{queries:{retry:false, refetchOnWindowFocus:false}}});
if (element) {
  const pages = {research:<Research/>,wallets:<Wallets/>,"run-directory":<RunsWorkspace/>,
    "joint-replay":<JointReplay/>,"selection-review":<SelectionReview/>};
  const page = element.id==="operations" ? <Operations state={startupHealth()}/> : pages[element.id as keyof typeof pages];
  createRoot(element).render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
}

const period = document.getElementById("joint-period");
if (period) createRoot(period).render(<QueryClientProvider client={client}><JointPeriod/></QueryClientProvider>);

const joint = document.getElementById("joint-forward");
if (joint) createRoot(joint).render(<QueryClientProvider client={client}><JointForward/></QueryClientProvider>);

const builder = document.getElementById("strategy-builder");
if (builder) createRoot(builder).render(<QueryClientProvider client={client}><StrategyBuilder/></QueryClientProvider>);
