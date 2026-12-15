import { useRef } from "react";

// Paleta de gráficas naawa (B-016, 2026-12-10). Decisión y cifras de validación en
// BITACORA.md (entrada «Paleta naawa aplicada a las gráficas»); todas salen de `validate_palette.js`
// (skill dataviz, simulación Machado 2009 severidad 1.0).
//
// Tres patrones, en este orden de preferencia:
//   1. Un dato + contexto: el dato que importa en `chartColor(0)`, el resto en `chartContext()`,
//      el total o único resaltado en `chartHighlight()`. Es el default naawa y el más seguro para
//      daltonismo, porque separa por claridad y no por tono.
//   2. Polaridad (suma / resta): `chartPolarity()`. Verde Marca / terracota claro: ΔE 20.1 con
//      daltonismo. El par del brandbook (#455F51 / #8F5334) da ΔE 4.3 y no se usa.
//   3. Identidad de varias series: la categórica de 5, en orden fijo. Es la del brandbook
//      reordenada: el terracota pasa a la 4.ª posición, porque verde y terracota (1 y 3 en el
//      orden original) colapsan con protanopía (ΔE 2.8). Los 3 primeros pasan todos contra
//      todos y los 5 entre vecinos. La 6.ª serie en adelante va a «Otros» (`overflowColor`),
//      nunca a un tono nuevo. El oliva (2) queda en 2.5:1 sobre blanco: no lo uses para líneas
//      sin etiqueta directa.
const CATEGORICAL_LIGHT = [
  "#2E7D55", // verde
  "#9AAE45", // oliva
  "#2F66A8", // azul
  "#B4693F", // terracota
  "#7C376F", // ciruela
] as const;

const CATEGORICAL_DARK = [
  "#14874E",
  "#97A941",
  "#4773AB",
  "#A05F38",
  "#B855A6",
] as const;

export const MAX_CATEGORICAL_SERIES = CATEGORICAL_LIGHT.length;

// «Otros»: Gris 500 del brandbook (solo relleno, nunca texto).
const OVERFLOW_LIGHT = "#8E8E88";
const OVERFLOW_DARK = "#6B736D";

// Contexto (base, «resto», lo que no es el dato principal): Gris 300 del brandbook.
const CONTEXT_LIGHT = "#C8C8C2";
const CONTEXT_DARK = "#4A534D";

// Total o único dato resaltado: Grafito en claro, tinta clara en oscuro.
const HIGHLIGHT_LIGHT = "#222623";
const HIGHLIGHT_DARK = "#F2F3EF";

const POLARITY_LIGHT = { positive: "#455F51", negative: "#C79071" } as const;
const POLARITY_DARK = { positive: "#A3B56A", negative: "#B06D47" } as const;

// Ejes, retícula, tooltip: los mismos tokens que la UI (globals.css), para que las gráficas no
// arrastren los grises fríos de antes del rediseño.
const CHROME_LIGHT = { muted: "#6e6e68", line: "#e2e2dc", surface: "#ffffff", ink: "#1c2b21" } as const;
const CHROME_DARK = { muted: "#a0a29a", line: "#2e3631", surface: "#1c221e", ink: "#f2f3ef" } as const;

// Estados (reservados, siempre con ícono + etiqueta): alineados a los tokens good/warn/bad.
export const CHART_STATUS_LIGHT = {
  good: "#2e7d55",
  warning: "#b07a00",
  serious: "#b4693f",
  critical: "#8f5334",
} as const;

export const CHART_STATUS_DARK = {
  good: "#6cc391",
  warning: "#e2b354",
  serious: "#e0997a",
  critical: "#d0705a",
} as const;

export function chartContext(isDark: boolean): string {
  return isDark ? CONTEXT_DARK : CONTEXT_LIGHT;
}

export function chartHighlight(isDark: boolean): string {
  return isDark ? HIGHLIGHT_DARK : HIGHLIGHT_LIGHT;
}

export function chartPolarity(isDark: boolean): { positive: string; negative: string } {
  return isDark ? POLARITY_DARK : POLARITY_LIGHT;
}

export function chartChrome(isDark: boolean): { muted: string; line: string; surface: string; ink: string } {
  return isDark ? CHROME_DARK : CHROME_LIGHT;
}

/**
 * Orden estable de grupos para asignar color: primero los de medios (`Group.apply_media_transform`),
 * luego el resto de no estacionales, al final los estacionales; alfabético dentro de cada bloque.
 * Así medios queda en el verde (slot 1), el «dato principal» naawa, en todas las páginas.
 */
export function groupColorOrder(
  groups: { name: string; isSeasonal?: boolean | null; isMedia?: boolean | null }[]
): string[] {
  const rank = (g: { isSeasonal?: boolean | null; isMedia?: boolean | null }) =>
    g.isMedia ? 0 : g.isSeasonal ? 2 : 1;
  return [...groups].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).map((g) => g.name);
}

export function categoricalPalette(isDark: boolean): readonly string[] {
  return isDark ? CATEGORICAL_DARK : CATEGORICAL_LIGHT;
}

export function chartColor(index: number, isDark: boolean): string {
  const palette = categoricalPalette(isDark);
  if (index < palette.length) return palette[index];
  // Más allá de los 5 slots, gris compartido en vez de ciclar tonos (ciclar rompe la garantía de
  // separación para daltonismo).
  return isDark ? OVERFLOW_DARK : OVERFLOW_LIGHT;
}

// Same neutral `chartColor` folds extra series into — exposed directly for callers that build
// their own explicit "Otros/Other" aggregate series instead of letting the palette overflow.
export function overflowColor(isDark: boolean): string {
  return isDark ? OVERFLOW_DARK : OVERFLOW_LIGHT;
}

/**
 * Assigns a stable color per name given a fixed, deterministic ordering
 * (e.g. names sorted once upstream) — never re-derive order from a hash or
 * from render-time filtering, or colors will repaint as filters change.
 */
export function assignCategoricalColors(orderedNames: string[], isDark: boolean): Record<string, string> {
  const map: Record<string, string> = {};
  orderedNames.forEach((name, index) => {
    map[name] = chartColor(index, isDark);
  });
  return map;
}

/**
 * Sticky group→color assignment across re-fetches (date range/filter changes) — fixes the
 * repaint bug `assignCategoricalColors` has when re-sorting a *filtered* list: dropping one
 * name shifts every later name's index. Here the index, once assigned, never changes; a
 * name that drops out of view and comes back later gets its original color back. Reset the
 * registry (pass a new `resetKey`, e.g. the selected model id) when the identity of "what a
 * name refers to" changes, not on every data refresh.
 */
export function useStableCategoricalColor(resetKey: unknown) {
  const registryRef = useRef<Map<string, number>>(new Map());
  const resetKeyRef = useRef(resetKey);
  if (resetKeyRef.current !== resetKey) {
    registryRef.current = new Map();
    resetKeyRef.current = resetKey;
  }
  return function colorFor(name: string, isDark: boolean): string {
    const registry = registryRef.current;
    if (!registry.has(name)) registry.set(name, registry.size);
    return chartColor(registry.get(name)!, isDark);
  };
}
