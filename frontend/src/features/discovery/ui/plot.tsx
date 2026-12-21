import { Component, lazy, Suspense, type ComponentProps, type ReactNode } from "react"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

export class PlotBoundary extends Component<
  { children: ReactNode; returnToList?: () => void },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (this.state.failed && !this.props.returnToList)
      return <Alert>Chart unavailable. Inspect the dated values in the receipt or profile.</Alert>
    return this.state.failed ? (
      <Alert>
        Chart unavailable. Exact values are still in the rankings.
        <Button variant="outline" onClick={this.props.returnToList}>
          View exact rankings
        </Button>
      </Alert>
    ) : (
      this.props.children
    )
  }
}

const Chart = lazy(() => import("./history-chart"))
export function HistoryChart(props: ComponentProps<typeof Chart>) {
  return (
    <PlotBoundary>
      <Suspense fallback={<p>Loading chart…</p>}>
        <Chart {...props} />
      </Suspense>
    </PlotBoundary>
  )
}
