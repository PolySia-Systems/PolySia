import { Workspace } from "@/workspace/shell"
import { usePreferences } from "@/platform/preferences/settings"

// A different consumer of the same workspace contract, with no ranking feature.
export function Discovery() {
  const { data } = usePreferences()
  return (
    <Workspace>
      <h1>Workspace preferences</h1>
      <p>Time zone {data?.zone}</p>
    </Workspace>
  )
}
