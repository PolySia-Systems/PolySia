import {createRoot} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {Research} from "./research";
import {Operations} from "./operations";
import {SelectionReview} from "./selection-review";
import {startupHealth} from "./api";
import {JointPeriod} from "./joint-period";
import {JointForward} from "./joint-forward";
import {RunsWorkspace} from "./runs-workspace";
import {JointReplay} from "./joint-replay";
import {Wallets} from "./wallets";
import "./style.css";

const pages = {
  research: Research,
  operations: () => <Operations state={startupHealth()}/>,
  wallets: Wallets,
  "run-directory": RunsWorkspace,
  "selection-review": SelectionReview,
  "joint-period": JointPeriod,
  "joint-forward": JointForward,
  "joint-replay": JointReplay,
};

const mount = document.querySelector<HTMLElement>(Object.keys(pages).map(id => "#"+id).join(","));
if (mount) {
  const Page = pages[mount.id as keyof typeof pages];
  const client = new QueryClient({defaultOptions:{queries:{retry:false, refetchOnWindowFocus:false}}});
  createRoot(mount).render(<QueryClientProvider client={client}><Page/></QueryClientProvider>);
}
