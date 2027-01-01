/** The idea of the product in one drawing: recorded observations up to now, then the 48 hours the model looks at.
    An illustration, not data. */
const trace = (y: number, points: number[]) => points.map((p, i) => `${i ? "L" : "M"}${i * 26} ${y - p}`).join(" ");
const HEART = [2, 5, 3, 8, 6, 4, 9, 7, 11, 10, 15, 13, 19, 22];
const SATURATION = [16, 15, 17, 14, 16, 15, 12, 14, 11, 12, 8, 9, 5, 3];
const LACTATE = [1, 2, 1, 3, 2, 4, 3, 5, 6, 8, 9, 12, 14, 18];
const NOW = 338;

export function HorizonGraphic({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 640 190" className={className} aria-hidden>
      <rect x={NOW} y={14} width={302} height={148} fill="var(--color-teal)" opacity={0.2} />
      {[14, 63, 112, 162].map((y) => (
        <line key={y} x1={0} x2={640} y1={y} y2={y} stroke="var(--color-navy-line)" strokeWidth={1} />
      ))}
      {[
        ["Heart rate", trace(54, HEART), HEART, 54],
        ["Oxygen saturation", trace(104, SATURATION), SATURATION, 104],
        ["Lactate", trace(153, LACTATE), LACTATE, 153],
      ].map(([name, d, values, y]) => (
        <g key={name as string}>
          <path d={d as string} fill="none" stroke="var(--color-on-navy)" strokeWidth={1.6} strokeLinejoin="round" opacity={0.85} />
          <circle cx={NOW} cy={(y as number) - (values as number[]).at(-1)!} r={3.5} fill="var(--color-on-navy)" />
          <text x={0} y={(y as number) - 27} fill="var(--color-on-navy)" fontSize={10.5} opacity={0.8}>
            {name as string}
          </text>
        </g>
      ))}
      <path d={`M${NOW} 128 C420 122 500 92 640 34 L640 98 C520 118 430 131 ${NOW} 132Z`} fill="var(--color-cyan)" opacity={0.24} />
      <path d={`M${NOW} 130 C425 126 510 106 640 66`} fill="none" stroke="var(--color-cyan)" strokeWidth={2.5} strokeLinecap="round" />
      <line x1={NOW} x2={640} y1={88} y2={88} stroke="#fff" strokeWidth={1} strokeDasharray="4 4" opacity={0.65} />
      <text x={NOW + 10} y={82} fill="#fff" fontSize={10.5} opacity={0.85}>
        Review threshold
      </text>
      <circle cx={568} cy={88} r={5} fill="var(--color-midnight)" stroke="var(--color-cyan)" strokeWidth={2.5} />
      <line x1={NOW} x2={NOW} y1={6} y2={168} stroke="var(--color-cyan)" strokeWidth={1.5} />
      <g fill="var(--color-on-navy)" fontSize={11}>
        <text x={0} y={183}>
          Recorded observations
        </text>
        <text x={NOW} y={183} textAnchor="middle" fill="#fff" fontWeight={600}>
          Now
        </text>
        <text x={640} y={183} textAnchor="end">
          Next 48 hours
        </text>
      </g>
    </svg>
  );
}
