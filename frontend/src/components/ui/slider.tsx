import { Slider } from "@base-ui/react/slider"

export function RangeSlider({
  value,
  label,
  onChange,
  disabled,
}: {
  value: [number, number]
  label: string
  onChange: (range: number[]) => void
  disabled?: boolean
}) {
  return (
    <Slider.Root
      value={value}
      onValueChange={onChange}
      disabled={disabled}
      min={0}
      max={100}
      step={1}
      minStepsBetweenValues={1}
      thumbCollisionBehavior="none"
    >
      <Slider.Label className="text-sm font-medium">{label}</Slider.Label>
      <Slider.Control className="mx-3 flex min-h-target touch-none select-none items-center">
        <Slider.Track className="relative h-2 w-full rounded-full bg-muted-foreground/30">
          <Slider.Indicator className="rounded-full bg-primary" />
          {["From", "Until"].map((name, i) => (
            <Slider.Thumb
              key={name}
              data-slot="slider-thumb"
              index={i}
              aria-label={label + " · " + name + " percent"}
              className="size-6 rounded-full border-2 border-primary bg-background shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />
          ))}
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  )
}
