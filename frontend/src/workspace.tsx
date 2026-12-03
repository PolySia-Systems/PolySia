import {createRoot} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {Operations} from "./operations";
import {SelectionReview} from "./selection-review";
import {startupHealth} from "./api";
import "./style.css";

const element = document.getElementById("operations") ?? document.getElementById("selection-review");
if (element) {
  const page = element.id === "operations" ? <Operations state={startupHealth()}/> : <SelectionReview/>;
  const client = new QueryClient({defaultOptions:{queries:{retry:false, refetchOnWindowFocus:false}}});
  createRoot(element).render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
}
