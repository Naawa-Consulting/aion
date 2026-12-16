"use client";

import React, { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { apiFetch } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { formatChartPercent } from "@/lib/chart-format";

// B-006 — «Revisión del modelo»: lista de resultados sospechosos del modelo (coeficiente de
// medios negativo, ajuste bajo, colinealidad, ...). Las reglas y umbrales viven en el backend
// (services/model_checks.py, GET /analysis/{id}/checks) para que Modelado, Análisis y el Resumen
// ejecutivo muestren exactamente la misma lista. Sin avisos (o si la consulta falla: es un
// complemento, no bloquea la pantalla) no se renderiza nada.

type ModelCheckVariable = { name: string; display_name: string; value: number | null };
type ModelCheck = {
  code: string;
  severity: "high" | "medium";
  value: number | null;
  threshold: number | null;
  variables: ModelCheckVariable[];
};
type ModelChecksResponse = { model_id: string; checks: ModelCheck[] };

const names = (vars: ModelCheckVariable[]) => vars.map((v) => v.display_name).join(", ");

function messageValues(check: ModelCheck): Record<string, string | number> {
  const vars = check.variables;
  switch (check.code) {
    case "MEDIA_NOT_SIGNIFICANT":
      return {
        vars: vars.map((v) => `${v.display_name} (p = ${formatNumber(v.value, 2)})`).join(", "),
        threshold: formatNumber(check.threshold, 2),
      };
    case "HIGH_COLLINEARITY":
      return {
        vars: vars.map((v) => `${v.display_name} (${formatNumber(v.value, 1)})`).join(", "),
        threshold: formatNumber(check.threshold, 0),
      };
    case "LOW_FIT":
      return { value: formatNumber(check.value, 2), threshold: formatNumber(check.threshold, 2) };
    case "AUTOCORRELATION":
      return { value: formatNumber(check.value, 2) };
    case "DECAY_AT_GRID_EDGE":
      return { vars: names(vars), threshold: formatNumber(check.threshold, 2) };
    case "LAG_AT_GRID_EDGE":
      return { vars: names(vars), threshold: Math.round(check.threshold ?? 0) };
    case "DOMINANT_CHANNEL":
      return { vars: names(vars), value: formatChartPercent((check.value ?? 0) * 100, 0) };
    default:
      return { vars: names(vars), count: vars.length };
  }
}

export function ModelChecks({ modelId, className }: { modelId: string | null | undefined; className?: string }) {
  const t = useTranslations("modelChecks");
  const [checks, setChecks] = useState<ModelCheck[]>([]);

  useEffect(() => {
    setChecks([]);
    if (!modelId) return;
    let cancelled = false;
    apiFetch<ModelChecksResponse>(`/analysis/${modelId}/checks`)
      .then((data) => {
        if (!cancelled) setChecks(data.checks ?? []);
      })
      .catch(() => {
        if (!cancelled) setChecks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [modelId]);

  const known = checks.filter((c) => t.has(`codes.${c.code}`));
  if (!known.length) return null;

  return (
    <section
      aria-label={t("title")}
      className={["bg-warn-bg px-4 py-3 text-sm text-warn no-print", className].filter(Boolean).join(" ")}
    >
      <p className="font-sans font-semibold">
        {t("title")} · {t("count", { count: known.length })}
      </p>
      <ul className="mt-1.5 list-disc space-y-1 pl-5">
        {known.map((check) => (
          <li key={check.code} className={check.severity === "high" ? "font-medium" : undefined}>
            {t(`codes.${check.code}`, messageValues(check))}
          </li>
        ))}
      </ul>
    </section>
  );
}
