"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Input } from "./input";
import { NUMBER_LOCALE } from "@/lib/format";

// Campo numérico con separador de miles en vivo ("1,234,567.89"), en la misma convención fija que
// el resto de la app (`NUMBER_LOCALE`: punto decimal, coma de miles). Es un `<input type="text">`
// con `inputMode="decimal"` (teclado numérico en móvil): un `type="number"` nativo no admite comas
// en su valor. Acepta pegar "$5,000.00" o "5000" indistintamente.
//
// Para cantidades chicas (tasas, rezagos, periodos) sigue bastando `<Input type="number">`; este
// componente es para montos y conteos que pueden llegar a miles.

type NumberInputProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "type" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step"
> & {
  value: number | null | undefined;
  /** Se llama en cada tecla con el número ya interpretado (`null` si el campo está vacío). */
  onValueChange?: (value: number | null) => void;
  /** Máximo de decimales que se pueden escribir y que se muestran al formatear. */
  maxDecimals?: number;
  allowNegative?: boolean;
};

const SIGNIFICANT = /[0-9.\-]/;

/** "-1234567.8" → "-1,234,567.8", conservando lo que el usuario está escribiendo ("12." , "0.50"). */
export function groupNumberText(raw: string, maxDecimals: number, allowNegative: boolean): string {
  let s = raw.replace(/[^0-9.\-]/g, "");
  const negative = allowNegative && s.startsWith("-");
  s = s.replace(/-/g, "");
  const dot = s.indexOf(".");
  let intPart = dot === -1 ? s : s.slice(0, dot);
  let decPart = dot === -1 ? null : s.slice(dot + 1).replace(/\./g, "");
  if (maxDecimals <= 0) decPart = null;
  else if (decPart !== null) decPart = decPart.slice(0, maxDecimals);
  intPart = intPart.replace(/^0+(?=\d)/, "");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${decPart !== null ? `.${decPart}` : ""}`;
}

function parseGrouped(text: string): number | null {
  const cleaned = text.replace(/,/g, "");
  if (cleaned === "" || cleaned === "-" || cleaned === "." || cleaned === "-.") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function formatValue(value: number | null | undefined, maxDecimals: number): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  return new Intl.NumberFormat(NUMBER_LOCALE, { maximumFractionDigits: maxDecimals }).format(value);
}

export const NumberInput = React.forwardRef<HTMLInputElement, NumberInputProps>(
  ({ value, onValueChange, maxDecimals = 2, allowNegative = false, onFocus, onBlur, ...props }, forwardedRef) => {
    const innerRef = useRef<HTMLInputElement | null>(null);
    const [text, setText] = useState(() => formatValue(value, maxDecimals));
    const focused = useRef(false);
    // Se incrementa al salir del campo: fuerza a volver a leer `value`. Si el padre rechazó lo que
    // se escribió (p. ej. un negativo en una celda de medios), el campo vuelve al último valor
    // aceptado en vez de seguir mostrando el texto rechazado.
    const [blurTick, setBlurTick] = useState(0);
    // Posición del cursor medida en "caracteres significativos" (dígitos, punto, signo): las comas
    // que se insertan o quitan al reagrupar no cuentan, así el cursor no salta al teclear en medio.
    const pendingCaret = useRef<number | null>(null);

    // Mientras no se está editando, el campo refleja el valor externo (p. ej. el presupuesto que se
    // precarga desde la hoja). Durante la edición manda el texto local.
    useEffect(() => {
      if (!focused.current) setText(formatValue(value, maxDecimals));
    }, [value, maxDecimals, blurTick]);

    useLayoutEffect(() => {
      const el = innerRef.current;
      if (!el || pendingCaret.current === null) return;
      let seen = 0;
      let pos = 0;
      while (pos < text.length && seen < pendingCaret.current) {
        if (SIGNIFICANT.test(text[pos])) seen += 1;
        pos += 1;
      }
      el.setSelectionRange(pos, pos);
      pendingCaret.current = null;
    }, [text]);

    return (
      <Input
        {...props}
        ref={(el) => {
          innerRef.current = el;
          if (typeof forwardedRef === "function") forwardedRef(el);
          else if (forwardedRef) forwardedRef.current = el;
        }}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={text}
        onFocus={(event) => {
          focused.current = true;
          onFocus?.(event);
        }}
        onChange={(event) => {
          const raw = event.target.value;
          const caret = event.target.selectionStart ?? raw.length;
          pendingCaret.current = raw.slice(0, caret).split("").filter((c) => SIGNIFICANT.test(c)).length;
          const next = groupNumberText(raw, maxDecimals, allowNegative);
          setText(next);
          onValueChange?.(parseGrouped(next));
        }}
        onBlur={(event) => {
          focused.current = false;
          // Normaliza lo que quedó a medias ("1,234." → "1,234").
          setText(formatValue(parseGrouped(text), maxDecimals));
          onBlur?.(event);
          setBlurTick((tick) => tick + 1);
        }}
      />
    );
  }
);

NumberInput.displayName = "NumberInput";
