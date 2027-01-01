import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import "@/components/theme.css"
import "@/components/premier.css"
import { App } from "./App"
import { SignIn } from "./SignIn"
import { useSession } from "@/platform/preferences/session"
import { useLayoutEffect } from "react"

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
function Entry() {
  const session = useSession()
  useLayoutEffect(() => {
    if (session.target && !session.active) {
      client.clear()
      document.title = "Sign in · PolySia"
    }
  }, [session])
  return session.target && !session.active ? (
    <SignIn target={session.target} />
  ) : (
    <App signedIn={session.active} />
  )
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <Entry />
  </QueryClientProvider>
)
