import type { Hour, HourState } from "@/lib/types";
import { tally } from "@/lib/view";

const FILL: Record<HourState, string> = {
  real: "#1e7a4e",
  bought: "#8cc2a4",
  waiting: "#ddede3",
  dirty: "#f2552c",
  future: "#2c2e35",
};

const W = 480;
const CX = 240;
const CY = 252;
const R_OUT = 222;
const R_IN = 168;
const SUN_R = 140;
const SUNRISE = 6 + 41 / 60;
const SUNSET = 18 + 39 / 60;

const angle = (h: number) => Math.PI - (h / 24) * Math.PI; // 00:00 on the left, 24:00 on the right
const pt = (r: number, a: number) => [CX + r * Math.cos(a), CY - r * Math.sin(a)] as const;

function segment(i: number) {
  const gap = 0.012;
  const a0 = angle(i) - gap;
  const a1 = angle(i + 1) + gap;
  const [x0, y0] = pt(R_OUT, a0);
  const [x1, y1] = pt(R_OUT, a1);
  const [x2, y2] = pt(R_IN, a1);
  const [x3, y3] = pt(R_IN, a0);
  return `M${x0} ${y0} A${R_OUT} ${R_OUT} 0 0 1 ${x1} ${y1} L${x2} ${y2} A${R_IN} ${R_IN} 0 0 0 ${x3} ${y3} Z`;
}

/** Today as 24 segments on a half circle, a dotted sun path from sunrise to sunset, and a knob on the current hour. */
export function DayDial({ hours, nowLagos }: { hours: Hour[]; nowLagos: number | null }) {
  const t = tally(hours);
  const [sx0, sy0] = pt(SUN_R, angle(SUNRISE));
  const [sx1, sy1] = pt(SUN_R, angle(SUNSET));
  const knob = nowLagos !== null ? pt((R_OUT + R_IN) / 2, angle(nowLagos + 0.5)) : null;
  const sunDot = nowLagos !== null && nowLagos + 0.5 > SUNRISE && nowLagos + 0.5 < SUNSET ? pt(SUN_R, angle(nowLagos + 0.5)) : null;
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${W} 272`} className="block h-auto w-full" role="img" aria-label={`Today: ${t.clean} of ${t.decided} decided hours clean`}>
        {hours.map((h, i) => (
          <path key={h.id} d={segment(i)} fill={FILL[h.state]} stroke={h.state === "waiting" ? "#1e7a4e" : "none"} strokeDasharray={h.state === "waiting" ? "4 3" : undefined} strokeWidth={1.5}>
            <title>{`${String(i).padStart(2, "0")}:00 ${h.state === "future" ? "not yet" : h.state}`}</title>
          </path>
        ))}
        <path d={`M${sx0} ${sy0} A${SUN_R} ${SUN_R} 0 0 1 ${sx1} ${sy1}`} fill="none" stroke="#f2b533" strokeWidth="2" strokeDasharray="1 7" strokeLinecap="round" />
        {sunDot ? <circle cx={sunDot[0]} cy={sunDot[1]} r="7" fill="#f2b533" /> : null}
        {knob ? (
          <g>
            <circle cx={knob[0]} cy={knob[1]} r="15" fill="#f6f5f1" />
            <circle cx={knob[0]} cy={knob[1]} r="7" fill="#f2552c" />
          </g>
        ) : null}
        {[0, 6, 12, 18, 24].map((h) => {
          const [x, y] = pt(R_OUT + 14, angle(h));
          return (
            <text key={h} x={x} y={h === 0 || h === 24 ? y + 18 : y} textAnchor="middle" className="num" fontSize="11" fill="#8a8c94">
              {String(h).padStart(2, "0")}
            </text>
          );
        })}
        <text x={CX} y={CY - 40} textAnchor="middle" fill="#f6f5f1" style={{ fontFamily: "var(--font-display)", fontWeight: 600 }} fontSize="52">
          {t.clean} of {t.decided}
        </text>
        <text x={CX} y={CY - 14} textAnchor="middle" fill="#b9bac0" fontSize="14">
          hours clean today
        </text>
      </svg>
      <figcaption className="num mt-1 text-center text-[11px] text-sun">Sun up 06:41 to 18:39</figcaption>
    </figure>
  );
}
