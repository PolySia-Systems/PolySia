import { useState, useEffect } from "react"
import { useQuery } from "@tanstack/react-query"
import { example, initialFor } from "../data/requests"

export function useExample(plan?: Parameters<typeof example>[0]) {
  const key = JSON.stringify(plan)
  const [ready, setReady] = useState<string>()
  useEffect(() => {
    const timer = setTimeout(() => setReady(key), 220)
    return () => clearTimeout(timer)
  }, [key])
  const result = useQuery({
    queryKey: ["entry-example", plan],
    initialData: initialFor(plan),
    enabled: !!plan && key === ready,
    queryFn: ({ signal }) => example(plan!, signal),
    staleTime: Infinity,
    retry: false,
  })
  return result
}
