import { pause, resume, supervise, unsupervise } from "@/generated/api/sdk.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { verifiedRun } from "@/domain/run"
import { identical } from "@/platform/transport/values"

const commands = { pause, resume, supervise, unsupervise }
export type Control = keyof typeof commands
type Run = import("@/generated/api/types.gen").RunResponse
function applied(action: Control, state: Run["state"], unchanged: boolean) {
  switch (action) {
    case "pause":
      return state.paused
    case "resume":
      return !state.paused && !state.gap
    case "supervise":
      return state.supervised
    case "unsupervise":
      return !state.supervised && (unchanged || state.paused)
  }
}
export async function change({ action, run }: { action: Control; run: Run }) {
  const body = { run: run.run, control_version: run.control_version }
  const { data } = await commands[action]({ ...policy(), body })
  if (
    data.run !== body.run ||
    (data.outcome === "unchanged") !== (data.control_version === body.control_version) ||
    (data.current &&
      (data.current.run !== run.run ||
        !verifiedRun(data.current) ||
        (data.current.control_version === data.control_version &&
          !applied(action, data.current.state, data.outcome === "unchanged")) ||
        !identical(data.current.config, run.config)))
  )
    throw new ReadError("The simulation receipt was inconsistent. Inspect current controls.")
  return data
}
