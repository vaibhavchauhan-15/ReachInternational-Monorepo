/**
 * PDFKPIStrip — Reusable KPI summary strip for all PDF/print reports.
 *
 * Renders a horizontal row of metric cards with label + value.
 * Supports "light" (neutral-100 bg) and "dark" (neutral-900 bg) variants.
 */

export interface PDFKPIItem {
  /** Metric label (e.g. "Total Logs") */
  label: string;
  /** Metric value (e.g. "86 Logs") */
  value: string;
  /** Optional color class for the value text (e.g. "text-sky-700", "text-sky-400") */
  valueColor?: string;
}

export interface PDFKPIStripProps {
  /** Array of metric items to display */
  items: PDFKPIItem[];
  /** Visual variant: "light" uses neutral-100 bg, "dark" uses neutral-900 bg with white text */
  variant?: "light" | "dark";
  /** Density setting: "thin" renders a sleeker, thinner strip; "ultra" fits dense 32-row pages */
  density?: "default" | "thin" | "ultra";
  /** Optional additional CSS classes */
  className?: string;
}

export function PDFKPIStrip({
  items,
  variant = "light",
  density = "thin",
  className = "",
}: PDFKPIStripProps) {
  const isLight = variant === "light";
  const isThin = density === "thin";
  const isUltra = density === "ultra";

  return (
    <div
      className={`grid gap-1 ${
        isUltra ? "py-0.5 px-1" : isThin ? "py-1 px-1.5" : "p-1.5"
      } rounded-lg text-center font-mono kpi-strip ${
        isLight
          ? "bg-neutral-100 border border-neutral-300"
          : "bg-neutral-900 text-white"
      } ${className}`}
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      {items.map((item, idx) => (
        <div key={idx} className="flex flex-col items-center justify-center min-w-0 w-full">
          <span
            className={`${
              isUltra
                ? "text-[6.8px] sm:text-[7.2px]"
                : isThin
                ? "text-[7.5px] sm:text-[8px]"
                : "text-[8px] sm:text-[9px]"
            } block max-w-full font-sans font-extrabold uppercase tracking-tight truncate leading-tight ${
              isLight ? "text-neutral-600" : "text-neutral-400"
            }`}
          >
            {item.label}
          </span>
          <span
            className={`${
              isUltra
                ? "text-[9.5px] sm:text-[10px]"
                : isThin
                ? "text-[10px] sm:text-[11px]"
                : "text-[11px] sm:text-[12px]"
            } font-black leading-tight ${
              item.valueColor || (isLight ? "text-neutral-900" : "text-white")
            }`}
          >
            {item.value}
          </span>
        </div>
      ))}
    </div>
  );
}
