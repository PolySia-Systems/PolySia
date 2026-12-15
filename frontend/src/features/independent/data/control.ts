import { pause, resume, supervise, unsupervise } from "@/generated/api/sdk.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { verifiedRun } from "@/domain/run"
import { identical } from "@/platform/transport/values"

const commands = { pause, resume, supervise, unsupervise }
export type Control = keyof typeof commands
type Run = import("@/generated/api/types.gen").RunResponse
export async function change({ action, run }: { action: Control; run: Run }) {
  const body = { run: run.run, control_version: run.control_version }
  const { data } = await commands[action]({ ...policy(), body })
  if (
    data.run !== body.run ||
    (data.outcome === "unchanged") !== (data.control_version === body.control_version) ||
    (data.current &&
      (data.current.run !== run.run ||
        !verifiedRun(data.current) ||
        !identical(data.current.config, run.config)))
  )
    throw new ReadError("The simulation receipt was inconsistent. Inspect current controls.")
  return data
}
