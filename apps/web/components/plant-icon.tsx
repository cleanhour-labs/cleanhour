import { House, SolarPanel, Wind } from "lucide-react";
import type { Plant } from "@/lib/config";

/** Each plant's mark: the roof as a house, the solar farm as a panel, the wind farm as wind. Colour follows the source. */
export const plantTone = (p: Plant) => (p.tech === "wind" ? "plant-wind" : p.simulated ? "plant-solar" : "plant-roof");

export function PlantIcon({ p, size = 40 }: { p: Plant; size?: number }) {
  const Icon = p.tech === "wind" ? Wind : p.simulated ? SolarPanel : House;
  return (
    <span className={`plant-icon ${plantTone(p)} grid shrink-0 place-items-center rounded-[12px]`} style={{ width: size, height: size }} aria-hidden="true">
      <Icon size={Math.round(size * 0.5)} strokeWidth={1.6} />
    </span>
  );
}
