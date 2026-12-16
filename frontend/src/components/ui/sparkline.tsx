import React from "react";

// Línea mínima de tendencia (B-005): solo la forma de la serie, sin ejes ni tooltip. Se escala a
// su propio mínimo/máximo, así que sirve para comparar formas, no magnitudes entre filas. Los
// huecos (`null`) cortan la línea en vez de inventar valores. Decorativa para lectores de
// pantalla: el dato que importa ya está en texto junto a ella.

type SparklineProps = {
  values: (number | null)[];
  color: string;
  width?: number;
  height?: number;
  strokeWidth?: number;
  className?: string;
};

export function Sparkline({ values, color, width = 88, height = 24, strokeWidth = 1.5, className }: SparklineProps) {
  const finite = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (finite.length < 2) return null;
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const range = max - min;
  const pad = strokeWidth;
  const stepX = values.length > 1 ? (width - pad * 2) / (values.length - 1) : 0;
  const toY = (v: number) =>
    range === 0 ? height / 2 : pad + (height - pad * 2) * (1 - (v - min) / range);

  const segments: string[] = [];
  let current = "";
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      if (current) segments.push(current);
      current = "";
      return;
    }
    const x = (pad + i * stepX).toFixed(1);
    const y = toY(v).toFixed(1);
    current += current ? ` L${x} ${y}` : `M${x} ${y}`;
  });
  if (current) segments.push(current);

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path
        d={segments.join(" ")}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}
