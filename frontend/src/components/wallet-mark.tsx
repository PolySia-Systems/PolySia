import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { useId, type CSSProperties } from "react"

// Small silhouettes stay readable at table size. Give each a distinct horizon,
// with a second ink for reflections, facets and open water.
const shade = "fill-avatar-foreground dark:fill-avatar"
const mid = "fill-avatar-sky"
const scenes = [
  // Beacon
  <>
    <path d="M16 11 0 7V17ZM20 11 36 7V17Z" opacity=".6" />
    <path
      className={shade}
      d="M0 25 12 23 14 21 16 11H20L22 23 29 24 36 29V36H0ZM13 9 18 5 23 9Z"
    />
    <path d="M16 9H20V12H16ZM16 14H20L20.5 17H15.5ZM15 20H21L21.5 23H14.5ZM1 27H13L5 28ZM10 30H23L14 31Z" />
  </>,
  // Sunset
  <>
    <circle cx="18" cy="14" r="9" />
    <path className={shade} d="M0 19 10 18 19 20 29 18 36 19V36H0Z" />
    <path d="M8 21H27L15 22ZM11 24H23L17 25.5ZM14 27H25L19 28.5ZM16 30H21L18 31Z" />
  </>,
  // Fox
  <>
    <path className={shade} d="M4 5 15 11H21L32 5 29 22 18 31 7 22Z" />
    <path className={mid} d="M6 8 11 11 9 15ZM30 8 25 11 27 15ZM12 13H24L18 27Z" />
    <path d="M6 18 14 20 18 27 22 20 30 18 29 23 18 32 7 23Z" />
    <path className={shade} d="M9 19 14 20 15 22 12 22ZM27 19 22 20 21 22 24 22ZM15 26H21L18 29Z" />
  </>,
  // Paper plane
  <>
    <path className={shade} d="M0 24 31 7 26 24 9 36H0Z" opacity=".55" />
    <path d="M3 17 31 7 23 29 15 22 10 25 10 20Z" />
    <path className={shade} d="M10 20 28 9 15 22 10 25Z" />
  </>,
  // Crescent
  <>
    <path d="M23 5A13 13 0 1 0 31 22 11 11 0 0 1 23 5Z" />
    <path className={shade} d="M0 27Q6 21 16 27T36 22V36H0Z" />
    <path d="m24 10 1.5 4 4 1.5-4 1.5-1.5 4-1.5-4-4-1.5 4-1.5Z" />
  </>,
  // Dunes
  <>
    <circle cx="25" cy="12" r="5" />
    <path d="M0 18Q6 18 11 13Q19 22 36 21V36H0Z" />
    <path className={mid} d="M0 23Q12 23 11 13Q19 22 36 21V36H0Z" />
    <path className={shade} d="M0 26Q8 23 18 24Q27 24 36 18V36H0Z" />
    <path d="M2 32Q22 28 36 19Q28 26 2 32Z" />
  </>,
  // Breaker
  <>
    <path d="M0 23C10 22 8 5 23 8Q29 9 30 16Q23 10 20 17Q18 25 36 21V36H0Z" />
    <path className={mid} d="M0 25Q8 25 12 17T24 11C11 15 16 30 36 22V36H0Z" />
    <path className={shade} d="M0 26Q9 21 19 27T36 24V36H0Z" />
    <path d="M1 27Q8 23 18 28T36 26Q30 34 18 29T1 27" />
  </>,
  // Globe
  <>
    <circle cx="18" cy="18" r="12" />
    <g
      className="stroke-avatar-foreground dark:stroke-avatar"
      strokeWidth="1.2"
      fill="none"
      transform="rotate(-30 18 18)"
    >
      <ellipse cx="18" cy="18" rx="6.5" ry="12" />
      <path d="M18 6V30M6 18H30M8 11Q18 16 28 11M8 25Q18 20 28 25" />
    </g>
  </>,
  // Peaks
  <>
    <path className={shade} d="M0 25 10 15 14 19 21 7 36 23V36H0Z" />
    <path d="M10 15 5 21 10 19 12 21 14 19ZM21 7 12 22 18 16 20 19 22 14 26 16 26 14 31 18Z" />
    <path
      className={mid}
      opacity=".7"
      d="M0 29 10 15 8 24 13 21 11 27 21 7 17 23 22 20 17 29 7 32Z"
    />
    <path d="M10 4 11 7 14 8 11 9 10 12 9 9 6 8 9 7Z" />
  </>,
  // Tides
  <g key="tides" fill="none" stroke="currentColor" strokeWidth="1.3">
    {Array.from({ length: 8 }, (_, i) => (
      <path key={i} d={"M-3 " + (11 + i * 2.5) + "q9 -8 19 0t23 -1"} />
    ))}
  </g>,
  // Island
  <>
    <circle cx="21" cy="14" r="9" />
    <path className={shade} d="M0 20 8 15 12 18 17 16 24 20 30 16 36 19V36H0Z" />
    <path d="M0 22Q9 18 18 22T36 21V22Q27 28 18 23T0 23ZM0 26Q9 22 18 26T36 25V26Q27 32 18 27T0 27ZM3 30Q9 26 18 30T33 30Q26 35 18 31T3 31Z" />
  </>,
  // Sail
  <>
    <path d="M17 5 6 21H17ZM19 8Q27 11 29 21H19Z" />
    <path className={shade} d="M4 22H32L27 27Q19 30 9 27ZM0 28Q10 26 18 29T36 26V36H0Z" />
    <path d="M3 29Q10 27 18 30T33 28Q27 34 18 31T3 29Z" />
  </>,
  // Orbit
  <>
    <circle cx="18" cy="18" r="10.5" className={shade} />
    <path d="M8 19Q10 6 23 10Q13 10 8 19Z" />
    <ellipse
      cx="18"
      cy="18"
      rx="17"
      ry="3"
      transform="rotate(-32 18 18)"
      strokeWidth="1.7"
      fill="none"
      stroke="currentColor"
    />
    <circle cx="9" cy="6" r="1.7" />
  </>,
  // Night watch
  <>
    <circle cx="24" cy="11" r="6" />
    <path
      className={shade}
      d="M0 33 8 26Q5 21 8 18L9 10 15 16H21L27 10 28 18Q31 22 28 26L36 33V36H0Z"
    />
    <path d="M10 20Q16 20 16 23Q12 24 10 20ZM26 20Q20 20 20 23Q24 24 26 20ZM16 25H20L18 27Z" />
  </>,
  // Compass
  <>
    <circle cx="18" cy="18" r="13" stroke="currentColor" fill="none" strokeWidth="1.25" />
    <path d="M25 6 21 21 10 30 14 15Z" />
    <path d="M25 6 18 18 14 15Z M10 30 18 18 21 21Z" className={shade} />
    <circle cx="18" cy="18" r="2" />
  </>,
  // Pines
  <>
    <circle cx="17" cy="13" r="10" />
    <path className={mid} d="M0 19 6 13 12 20 17 11 23 20 28 12 36 20V36H0Z" />
    <path className={shade} d="M0 13 5 21 9 12 14 24 19 16 22 22 26 9 30 21 34 15 36 19V36H0Z" />
  </>,
  // Crystal
  <>
    <path d="M18 3 30 17 18 33 6 17Z" />
    <path className={shade} d="M18 3V18L6 17ZM18 33V18L30 17Z" />
    <path className={mid} d="M18 3 23 17H30ZM18 33 13 17H6Z" />
  </>,
]

function WalletMark({ seed }: { seed: number }) {
  const sky = useId()
  const horizon = 42 + ((seed >>> 24) % 25)
  const scene = scenes[(seed >>> 8) % scenes.length]
  return (
    <svg
      viewBox="0 0 36 36"
      className="hidden size-full rounded-full text-avatar dark:text-avatar-foreground"
      aria-hidden
      fill="currentColor"
    >
      <defs>
        <linearGradient id={sky} x1="0%" y1="0%" x2="30%" y2="100%">
          <stop
            offset="0"
            className="text-avatar-foreground dark:text-avatar"
            stopColor="currentColor"
          />
          <stop offset={horizon / 100} className="text-avatar-sky" stopColor="currentColor" />
          <stop
            offset="1"
            className="text-avatar-sky"
            style={{ "--hue": seed % 360 } as CSSProperties}
            stopColor="currentColor"
          />
        </linearGradient>
      </defs>
      <rect width="36" height="36" fill={"url(#" + sky + ")"} />
      <circle cx={9 + (seed % 16)} cy="5" r=".65" />
      <circle cx="6" cy={10 + (seed % 9)} r=".8" />
      {scene}
      <circle cx="18" cy="18" r="17.5" fill="none" stroke="currentColor" opacity=".24" />
    </svg>
  )
}

export function TraderMark({
  address,
  initials,
  className = "size-6",
}: {
  address: string
  initials?: string
  className?: string
}) {
  const seed = Array.from(address).reduce(
    (hash, c) => Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0,
    2166136261
  )
  // Mix both halves so related addresses are less likely to share the same tint.
  const hue = ((seed ^ (seed >>> 16)) >>> 0) % 360
  return (
    <Avatar aria-hidden="true" className={className} style={{ "--hue": hue } as CSSProperties}>
      <AvatarFallback className="[&>span]:sr-only [&>svg]:block">
        {initials && <span>{initials}</span>}
        <WalletMark seed={seed} />
      </AvatarFallback>
    </Avatar>
  )
}
