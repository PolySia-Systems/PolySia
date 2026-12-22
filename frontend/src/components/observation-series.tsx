export function ObservationSeries({ rows }: { rows?: [string, string][] }) {
  if (!rows?.length) return null
  return (
    <dl className="mt-2 grid gap-1 tabular-nums">
      {rows.map(([at, value]) => (
        <div key={at} className="flex flex-wrap justify-between gap-x-2 border-b py-1">
          <dt className="text-muted-foreground">{at}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
