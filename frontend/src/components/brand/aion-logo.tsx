import React from "react";
import clsx from "clsx";

// Identidad de aion (B-014, canvas «Aion — rediseño con brandbook naawa»): cinco barras
// ascendentes = los cinco módulos del flujo; la última, en verde lima, es la predicción.
// `tone="positive"` sobre fondos claros, `tone="negative"` sobre el Verde Marca del riel.
type Tone = "positive" | "negative";

const BAR_COLORS: Record<Tone, { base: string; last: string }> = {
  positive: { base: "#455F51", last: "#A3B56A" },
  negative: { base: "#F6F6F4", last: "#CFDBA3" },
};

export function AionMark({
  size = 28,
  tone = "positive",
  title,
  className,
}: {
  size?: number;
  tone?: Tone;
  /** Con título el SVG es una imagen accesible; sin título es decorativo. */
  title?: string;
  className?: string;
}) {
  const { base, last } = BAR_COLORS[tone];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      className={clsx("shrink-0", className)}
      {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true })}
    >
      <rect x="1" y="28" width="5" height="12" fill={base} />
      <rect x="9" y="22" width="5" height="18" fill={base} />
      <rect x="17" y="16" width="5" height="24" fill={base} />
      <rect x="25" y="9" width="5" height="31" fill={base} />
      <rect x="33" y="0" width="5" height="40" fill={last} />
    </svg>
  );
}

// Símbolo + wordmark «aion» en League Spartan semibold, alineados por la base.
export function AionLogo({
  markSize = 34,
  wordSize = 48,
  tone = "positive",
  className,
}: {
  markSize?: number;
  wordSize?: number;
  tone?: Tone;
  className?: string;
}) {
  return (
    <span className={clsx("inline-flex items-end", className)} style={{ gap: Math.round(markSize * 0.3) }}>
      <AionMark size={markSize} tone={tone} />
      <span
        className={clsx("font-semibold", tone === "positive" ? "text-ink" : "text-white")}
        style={{ fontSize: wordSize, lineHeight: 0.72, letterSpacing: "-0.03em" }}
      >
        aion
      </span>
    </span>
  );
}

// Endoso «un producto de naawa»: el logo de naawa solo vive aquí, nunca como marca principal.
export function NaawaEndorsement({
  tone = "negative",
  label,
  className,
}: {
  tone?: Tone;
  label: string;
  className?: string;
}) {
  return (
    <span className={clsx("inline-flex items-center gap-4", className)}>
      <span
        className={clsx(
          "text-2xs font-medium uppercase tracking-label",
          tone === "negative" ? "text-[#C8C8C2]" : "text-muted"
        )}
      >
        {label}
      </span>
      {/* eslint-disable-next-line @next/next/no-img-element -- SVG estático de marca, sin optimización */}
      <img
        src={tone === "negative" ? "/brand/naawa-logo-negativo.svg" : "/brand/naawa-logo.svg"}
        alt="naawa"
        width={130}
        height={15}
        className="block h-[15px] w-[130px]"
      />
    </span>
  );
}
