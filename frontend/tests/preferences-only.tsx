import { Button } from "@/components/ui/button"
import { useQuery } from "@tanstack/react-query"
import { workspaceQuery } from "@/platform/workspace/query"
import { Table, TableBody, TableCell, TableRow, TableSpacing } from "@/components/ui/table"
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  SheetDescription,
} from "@/components/ui/sheet"
import { MetricValue } from "@/financial/values"

import { usePreferences } from "@/platform/preferences/settings"

// A different consumer of the same workspace contract, with no ranking feature.
export function Discovery(_props: Record<string, unknown>) {
  const { data } = usePreferences()
  const revision = useQuery({
    ...workspaceQuery,
    select: (data) => data.revision,
    refetchOnMount: false,
  })
  return (
    <>
      <h1>Workspace preferences</h1>
      <p>Time zone {data?.zone}</p>
      <p>Revision {revision.data}</p>
      <Button onClick={() => revision.refetch()}>Reload workspace</Button>
      {(["standard", "compact"] as const).map((density) => (
        <TableSpacing key={density} value={density}>
          <Table aria-label={density} density="records">
            <TableBody>
              <TableRow>
                <TableCell>
                  <MetricValue kind="amount" value="12345678901234567890.0000" />
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </TableSpacing>
      ))}
      <Sheet>
        <SheetTrigger>Inspect sample</SheetTrigger>
        <SheetContent side="bottom" className="w-full">
          <SheetTitle>Sample</SheetTitle>
          <SheetDescription>Signed change</SheetDescription>
          <MetricValue kind="change" value="-0.00001" />
        </SheetContent>
      </Sheet>
    </>
  )
}

// Replacing the whole feature tree also replaces its density sheet.
export function Density() {
  const { data } = usePreferences()
  return <span>{data?.tableSpacing}</span>
}

export function SystemHost() {
  return null
}

// No trader profile viewer in this replacement feature set.
export function Watchlist(
  _props: Record<string, unknown> & { inspect: (address: string) => void }
) {
  return null
}

export default Discovery
