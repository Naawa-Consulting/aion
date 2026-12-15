import React from "react";
import clsx from "clsx";

type StatCardProps = {
  label: string;
  value: string;
  size?: "lg" | "3xl" | "4xl";
  trend?: React.ReactNode;
  icon?: React.ReactNode;
  /** Línea de contexto bajo la cifra (texto, no badge). */
  caption?: React.ReactNode;
  /**
   * B-016 · tile de cifra destacada del canvas naawa: fondo grafito (`brand-deep`), cifra en lima.
   * Uno por página como máximo — es «el dato» de la vista; el resto de los tiles va normal.
   */
  featured?: boolean;
  className?: string;
};

const VALUE_SIZE = {
  // "lg" is for compact metadata tiles (row/column counts, dates) — not a KPI hero number, so it
  // skips straight to the smallest step of the type scale instead of 3xl/4xl.
  lg: "text-lg",
  // Rediseño naawa: un paso menos bajo `sm` — League Spartan es más ancha que la fuente anterior
  // y cifras como "87.585,8" llegaban al borde del tile en la grilla de 2 columnas a 375px.
  "3xl": "text-2xl sm:text-3xl",
  "4xl": "text-3xl sm:text-4xl",
} as const;

// Cifras largas ("290.391,6 MXN", con espacio irrompible del formato de moneda) bajan un paso
// más para no partirse dentro de la palabra en tiles angostos.
const LONG_VALUE_SIZE = {
  lg: "text-lg",
  "3xl": "text-xl sm:text-2xl",
  "4xl": "text-2xl sm:text-3xl",
} as const;
const LONG_VALUE_CHARS = 11;

// Regla dura de docs/DIRECCION-VISUAL.md §3: etiqueta y valor nunca comparten tamaño (a
// diferencia de CardHeader, donde ambos usaban text-lg font-semibold).
export function StatCard({ label, value, size = "3xl", trend, icon, caption, featured = false, className }: StatCardProps) {
  return (
    <div
      className={clsx(
        "min-w-0 p-5 sm:p-6",
        featured ? "border border-brand-deep bg-brand-deep dark:border-line" : "glass-card",
        className
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span className={clsx("text-2xs font-medium uppercase tracking-label", featured ? "text-[#c8c8c2]" : "text-muted")}>
          {label}
        </span>
        {icon}
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className={clsx("min-w-0 font-semibold tabular-nums", featured ? "text-lime" : "text-ink", (value.length > LONG_VALUE_CHARS ? LONG_VALUE_SIZE : VALUE_SIZE)[size])}>
          {/* El espacio irrompible del formato de moneda ("290.391,6 MXN") se vuelve normal para que la
              unidad pueda bajar de línea en tiles angostos en vez de desbordar. */}
          {value.replace(/\u00a0/g, " ")}
        </span>
        {trend}
      </div>
      {caption && (
        <div className={clsx("mt-2 font-sans text-xs", featured ? "text-[#c8c8c2]" : "text-ink-2")}>{caption}</div>
      )}
    </div>
  );
}
