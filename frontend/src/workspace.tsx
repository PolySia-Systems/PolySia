import {createRoot} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {Research} from "./research";
import {startupHealth} from "./api";
import "./style.css";

const pages = {
  research: async () => <Research/>,
  operations: async () => {
    const {Operations} = await import("./operations");
    return <Operations state={startupHealth()}/>;
  },
  wallets: async () => {
    const {Wallets} = await import("./wallets");
    return <Wallets/>;
  },
  "run-directory": async () => {
    const {RunsWorkspace} = await import("./runs-workspace");
    return <RunsWorkspace/>;
  },
  "selection-review": async () => {
    const {SelectionReview} = await import("./selection-review");
    return <SelectionReview/>;
  },
  "joint-period": async () => {
    const {JointPeriod} = await import("./joint-period");
    return <JointPeriod/>;
  },
  "joint-forward": async () => {
    const {JointForward} = await import("./joint-forward");
    return <JointForward/>;
  },
  "joint-replay": async () => {
    const {JointReplay} = await import("./joint-replay");
    return <JointReplay/>;
  },
};

const selector = Object.keys(pages).map(id => "#" + id).join(",");
const mount = document.querySelector<HTMLElement>(selector);
if (mount) {
  pages[mount.id as keyof typeof pages]().then(component => {
    const client = new QueryClient({defaultOptions:{queries:{retry:false, refetchOnWindowFocus:false}}});
    createRoot(mount).render(<QueryClientProvider client={client}>{component}</QueryClientProvider>);
  }).catch(() => {
    // The server-rendered recovery links stay usable if a release chunk cannot load.
    mount.querySelector("main p")?.setAttribute("role", "alert");
  });
}
