import { Button } from "@/components/ui/button"
export function ExportReport({ value, label }: { value: object; label: string }) {
  return (
    <Button
      variant="outline"
      type="button"
      onClick={() => {
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(value)], { type: "application/json" })
        )
        const link = document.createElement("a")
        link.href = url
        link.download = "polysia-" + label + ".json"
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 30000)
      }}
    >
      Download {label} JSON
    </Button>
  )
}
export function ExactEvidence({
  value,
  title = "Original evidence",
}: {
  value: unknown
  title?: string
}) {
  return (
    <details>
      <summary className="min-h-target cursor-pointer py-3 font-medium">{title}</summary>
      <pre className="text-caption whitespace-pre-wrap wrap-anywhere">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  )
}
