import { Workspace } from "@/workspace/shell"
import { ReadFailure } from "@/components/controls"
import { Skeleton } from "@/components/ui/skeleton"
import { usePreferences, tabAppearance } from "@/platform/preferences/settings"
import { Discovery } from "@/features/discovery"

export function App() {
  const settings = usePreferences()
  if (settings.isPending && !tabAppearance()) return null
  if (!settings.data)
    return (
      <Workspace>
        {settings.isPending ? (
          <div role="status">
            <span className="sr-only">Opening workspace</span>
            <Skeleton className="h-10 w-60 mb-6" />
            <Skeleton className="h-80" />
          </div>
        ) : (
          <ReadFailure error={settings.error} retry={() => settings.refetch()} />
        )}
      </Workspace>
    )
  return <Discovery savedPeriod={settings.data.period} zone={settings.data.zone} />
}
