import { useQuery } from "@tanstack/react-query"
import { directory, report } from "../data/reads"
export type Report = Awaited<ReturnType<typeof report>>
export type Entry = Report["journal"][number]
export function useDirectory(cursor?: string) {
  return useQuery({
    queryKey: ["runs", cursor],
    queryFn: ({ signal }) => directory(signal, cursor),
    retry: false,
    staleTime: 0,
  })
}
export function useReport(id: string, dates?: { from: string; through: string }) {
  return useQuery({
    queryKey: ["runExport", id, dates],
    queryFn: ({ signal }) => report(signal, id, dates),
    retry: false,
    staleTime: 0,
  })
}
