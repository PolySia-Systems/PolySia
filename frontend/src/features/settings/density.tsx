import { useState } from "react"
import { Rows3 } from "lucide-react"
import { Segments } from "@/components/controls"
import { EditActions } from "@/components/edit-actions"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetTrigger,
} from "@/components/ui/sheet"
import { spacingOptions } from "@/domain/preferences"
import { useDefaults } from "./state/use-settings"

export function Density() {
  const [open, setOpen] = useState(false)
  const state = useDefaults(open, false)
  const label = "Display density · " + spacingOptions[state.current.table_spacing]
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="hit desk"
            title={label}
            aria-label={label}
          />
        }
      >
        <Rows3 aria-hidden />
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Display density</SheetTitle>
          <SheetDescription>
            Choose how much space each row takes. Auto adapts to your screen. Your columns stay the
            same.
          </SheetDescription>
        </SheetHeader>
        <form
          className="grid gap-4 px-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (state.changed && state.valid && !state.conflict) void state.submit()
          }}
        >
          <Segments
            label="Table spacing"
            value={state.input.table_spacing}
            options={spacingOptions}
            disabled={state.busy || !!state.pending || state.discard}
            onChange={(table_spacing) => state.update({ table_spacing })}
          />
          <p>Saved for this workspace · {spacingOptions[state.current.table_spacing]}</p>
          {state.readError && (
            <p role="alert">
              Settings changed.{" "}
              <Button type="button" onClick={() => void state.refresh()}>
                Refresh
              </Button>
            </p>
          )}
          <EditActions
            state={state}
            valid={state.valid}
            title="Save density"
            labels={{ table_spacing: "Table spacing" }}
            afterDiscard={(form) => form.querySelector<HTMLElement>("[aria-pressed=true]")?.focus()}
          />
        </form>
      </SheetContent>
    </Sheet>
  )
}
