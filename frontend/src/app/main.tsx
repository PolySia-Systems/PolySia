import { Compass } from "lucide-react"
import { PrimaryNavigation, navigationItem } from "@/workspace/navigation"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import "@/components/theme.css"
import { App } from "./App"

const client = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      staleTime: 0,
    },
  },
})
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <PrimaryNavigation
      value={
        <a className={navigationItem} aria-current="page" href="#workspace">
          <Compass />
          Discovery
        </a>
      }
    >
      <App />
    </PrimaryNavigation>
  </QueryClientProvider>
)
