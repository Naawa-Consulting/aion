"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import type { TooltipProps } from "recharts";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import { Info, Printer } from "lucide-react";

import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { apiFetch, ApiError } from "@/lib/api";
import { ModelChecks } from "@/components/model-checks";
import { translateApiError } from "@/lib/error-messages";
import { ErrorText } from "@/components/ui/error-text";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip as InfoPopover } from "@/components/ui/tooltip";
import { StatCard } from "@/components/ui/stat-card";
import { Disclosure } from "@/components/ui/disclosure";
import { Tabs } from "@/components/ui/tabs";
import { ToggleChip } from "@/components/ui/toggle-chip";
import { Table, TableHeader, TableRow, Th, TableCell } from "@/components/ui/table";
import { WaterfallChart } from "@/components/charts/waterfall-chart";
import {
  assignCategoricalColors,
  chartColor,
  overflowColor,
  useStableCategoricalColor,
  CHART_STATUS_LIGHT,
  CHART_STATUS_DARK,
  MAX_CATEGORICAL_SERIES,
  chartChrome,
  chartContext,
  chartHighlight,
  groupColorOrder,
} from "@/lib/chart-colors";
import { formatChartNumber, formatChartPercent, formatCurrency } from "@/lib/chart-format";
import { buildContributionInsight } from "@/lib/insight-text";
import { EMPTY_VALUE } from "@/lib/format";
import { downloadBlob } from "@/lib/download";
import { useGlobalStore } from "@/lib/store";
import { useActiveCurrency } from "@/hooks/useActiveCompany";
import { useActiveRole } from "@/hooks/useCanEdit";

type Dataset = {
  id: string;
  display_name: string;
  columns: { name: string; dtype: string }[];
  frequency?: "daily" | "weekly" | "monthly" | null;
};
type ModelRole = "hero" | "challenger1" | "challenger2";
type Model = {
  id: string;
  name: string;
  dataset_id: string;
  role: ModelRole | null;
  r2: number;
  adj_r2: number;
  mae: number;
  rmse: number;
  mape: number | null;
};
type Summary = {
  model: { id: string; name: string; dataset_id: string; y_var: string; y_var_display_name?: string | null; y_var_unit?: string | null };
  include_intercept: boolean;
  intercept: number;
  total_contribution: number;
  as_percent: boolean;
  variables: any[];
  groups: any[];
  subgroups: any[];
};
type StackedData = { index: string[]; series: { key: string; values: number[] }[] };
type DatasetMeta = {
  id: string;
  name: string;
  rows: number;
  columns: number;
  time_column: string | null;
  date_min: string | null;
  date_max: string | null;
  version: number;
};
type DateBounds = { min: string | null; max: string | null };
type ChannelEconomics = {
  id: string;
  name: string;
  source_mode: string;
  proxy_variable: string | null;
  is_modeled: boolean;
  proxy_in_current_model: boolean;
  misconfigured: boolean;
  investment: number;
  revenue: number | null;
  contribution: number | null;
  roi: number | null;
  roas: number | null;
  share_of_investment: number;
  share_of_contribution: number | null;
  dollar_rate: number | null;
};
type EconomicsSummaryData = {
  economics_configured: boolean;
  totals: {
    investment: number;
    revenue: number;
    contribution: number;
    roi: number | null;
    roas: number | null;
    modeled_investment: number;
    non_modeled_investment: number;
  };
  channels: ChannelEconomics[];
};
type EconomicsStackedData = {
  index: string[];
  totals: { investment: number[]; revenue: number[] };
  series: { channel_id: string; channel_name: string; is_modeled: boolean; investment: number[]; revenue: (number | null)[] }[];
};
type ModelCoefficient = {
  name: string;
  is_media?: boolean;
  hill_k?: number | null;
  hill_s?: number | null;
  raw_mean?: number | null;
  decay?: number | null;
  lag?: number | null;
};

// Saturación de un canal en su punto de operación: la curva Hill evaluada en el promedio histórico
// del predictor (`raw_mean`), en [0, 1]. Misma cuenta que pinta el punto en las curvas de saturación
// y que usa la «Nota del modelo» (B-020). null si el coeficiente no tiene Hill o no hay promedio.
function hillSaturation(coef: ModelCoefficient | undefined): number | null {
  const k = coef?.hill_k ?? 0;
  const s = coef?.hill_s ?? 1;
  const mean = coef?.raw_mean ?? null;
  if (!k || !s || mean == null) return null;
  const xs = Math.pow(mean, s);
  return xs / (Math.pow(k, s) + xs || 1);
}

const MODEL_ROLES: readonly ModelRole[] = ["hero", "challenger1", "challenger2"];
const MODEL_ROLE_ORDER: Record<ModelRole, number> = {
  hero: 0,
  challenger1: 1,
  challenger2: 2,
};
const MODEL_ROLE_LABEL: Record<ModelRole, string> = {
  hero: "Hero",
  challenger1: "Ch. 1",
  challenger2: "Ch. 2",
};
const TIME_COLUMN_PLACEHOLDER = "__none__";
const BASELINE_KEY = "__baseline__";
const OTHER_SERIES_KEY = "__other__";

const clampDateValue = (value: string | null, bounds: DateBounds): string | null => {
  if (!value) return null;
  let next = value;
  if (bounds.min && next < bounds.min) next = bounds.min;
  if (bounds.max && next > bounds.max) next = bounds.max;
  return next;
};

const clampRange = (
  range: { start: string | null; end: string | null },
  bounds: DateBounds,
  changed: "start" | "end" | "bounds" = "bounds"
) => {
  const start = clampDateValue(range.start, bounds);
  const end = clampDateValue(range.end, bounds);
  if (start && end && start > end) {
    if (changed === "start") return { start, end: start };
    if (changed === "end") return { start: end, end };
    return { start, end: start };
  }
  return { start, end };
};

const normalizeDatasetMeta = (raw: any): DatasetMeta => ({
  id: raw.id,
  name: raw.name ?? raw.display_name ?? "",
  rows: raw.rows ?? raw.n_rows ?? 0,
  columns: raw.columns ?? raw.n_cols ?? 0,
  time_column: raw.time_column ?? raw.timeColumn ?? null,
  date_min: raw.date_min ?? raw.dateMin ?? null,
  date_max: raw.date_max ?? raw.dateMax ?? null,
  version: raw.version ?? 1,
});

const isBaselineKey = (key: string) => key.toLowerCase().includes("baseline") || key === "__intercept__";

function SecondaryLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex h-control-md items-center rounded-lg bg-accent-bg px-4 text-sm font-medium text-accent hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
    >
      {children}
    </Link>
  );
}

function InfoTooltip({ label, content }: { label: string; content: string }) {
  return (
    <InfoPopover content={<span style={{ whiteSpace: "normal", display: "block", width: "max-content", maxWidth: 220 }}>{content}</span>}>
      <button
        type="button"
        aria-label={label}
        className="-m-1.5 rounded-full p-1.5 text-muted transition hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <Info className="h-3 w-3" />
      </button>
    </InfoPopover>
  );
}

export default function AnalysisPage() {
  // useSearchParams (A10-R2, deep links) opts this tree out of static rendering unless wrapped
  // in Suspense — same pattern as app/login/page.tsx.
  return (
    <Suspense fallback={null}>
      <AnalysisPageContent />
    </Suspense>
  );
}

function AnalysisPageContent() {
  const t = useTranslations("analysis");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { resolvedTheme } = useTheme();
  const isDarkTheme = resolvedTheme === "dark";
  const mutedColor = isDarkTheme ? "#a0a29a" : "#6e6e68";
  const lineColor = isDarkTheme ? "#2e3631" : "#e2e2dc";
  const surfaceColor = isDarkTheme ? "#1c221e" : "#ffffff";
  const inkColor = isDarkTheme ? "#f2f3ef" : "#1c2b21";
  const {
    activeCompanyId,
    datasetId: storedDatasetId,
    setDatasetId: setStoredDatasetId,
    modelId: storedModelId,
    setModelId: setStoredModelId,
  } = useGlobalStore();
  const currency = useActiveCurrency();
  const router = useRouter();
  const searchParams = useSearchParams();
  // Capturado una sola vez al montar (A10-R2, deep links) — searchParams devuelve una instancia
  // nueva en cada render, así que leerlo directo en efectos posteriores reabriría el link cada
  // vez que este componente re-sincroniza la URL a sí mismo.
  const initialParamsRef = useRef(searchParams);
  const urlDateRangeAppliedRef = useRef(false);

  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [selectedDataset, setSelectedDataset] = useState("");
  const [models, setModels] = useState<Model[]>([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [stacked, setStacked] = useState<StackedData | null>(null);
  const [timeCol, setTimeCol] = useState(TIME_COLUMN_PLACEHOLDER);
  const [timeColumnDefault, setTimeColumnDefault] = useState<string | null>(null);
  const [datasetVersion, setDatasetVersion] = useState<number | null>(null);
  const [freq, setFreq] = useState<"day" | "week" | "month">(() => {
    const urlFreq = initialParamsRef.current.get("freq");
    return urlFreq === "day" || urlFreq === "week" || urlFreq === "month" ? urlFreq : "month";
  });
  const [groupBy, setGroupBy] = useState<"group" | "subgroup">("group");
  const [asPercent, setAsPercent] = useState(false);
  const [includeBaseline, setIncludeBaseline] = useState(true);
  const [viewMode, setViewMode] = useState<"stacked" | "grouped">("stacked");
  const [tableView, setTableView] = useState<"group" | "group_subgroup" | "variable">("group");
  const [economics, setEconomics] = useState<EconomicsSummaryData | null>(null);
  const [economicsStacked, setEconomicsStacked] = useState<EconomicsStackedData | null>(null);
  const [economicsStackedLoading, setEconomicsStackedLoading] = useState(false);
  const [economicsStackedError, setEconomicsStackedError] = useState<string | null>(null);
  const [printedAt, setPrintedAt] = useState<string | null>(null);
  const [highlightedChannel, setHighlightedChannel] = useState<string>("");
  const [modelCoefficients, setModelCoefficients] = useState<ModelCoefficient[]>([]);
  const [modelYMean, setModelYMean] = useState<number | null>(null);
  const [groupFilter, setGroupFilter] = useState<string[]>([]);
  const [subgroupFilter, setSubgroupFilter] = useState<string[]>([]);
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
  const [loading, setLoading] = useState(false);
  const [summaryError, setSummaryError] = useState(false);
  const [initializing, setInitializing] = useState(true);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  // A08-R6: abierto por defecto para `modelador`/`admin_compania`, cerrado para `visualizador` —
  // `useActiveRole()` devuelve `null` mientras `/me/memberships` no ha resuelto (`membershipsLoading`
  // en `lib/store.ts`), así que se sincroniza una sola vez cuando el rol deja de ser `null`, en vez
  // de fijar el valor inicial de `useState` (que se evaluaría antes de que el rol real cargue).
  const activeRole = useActiveRole();
  const detailOpenSyncedRef = useRef(false);
  useEffect(() => {
    if (detailOpenSyncedRef.current || activeRole === null) return;
    detailOpenSyncedRef.current = true;
    setDetailOpen(activeRole === "modelador" || activeRole === "admin_compania");
  }, [activeRole]);
  const [activeTab, setActiveTab] = useState("table");
  // Fase 6/A10-R7: compare the currently selected model against a second one, side by side.
  const [compareModelId, setCompareModelId] = useState("");
  const [compareSummary, setCompareSummary] = useState<Summary | null>(null);
  const [compareEconomics, setCompareEconomics] = useState<EconomicsSummaryData | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [dateRange, setDateRange] = useState<{ start: string | null; end: string | null }>({
    start: null,
    end: null,
  });
  const [dateBounds, setDateBounds] = useState<DateBounds>({ min: null, max: null });
  const [stackedLoading, setStackedLoading] = useState(false);
  const [stackedError, setStackedError] = useState<string | null>(null);
  const [exportingSummary, setExportingSummary] = useState(false);
  const [exportingSummaryTable, setExportingSummaryTable] = useState(false);
  const [exportingStacked, setExportingStacked] = useState(false);
  const dateRangeInitializedRef = useRef(false);
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);
  // A03-R5: aislar una serie con clic en la leyenda (persistente, distinto del resaltado por
  // hover de `highlightedKey` de arriba) — `Bar`/`Line` de recharts sí soportan `hide`, solo
  // faltaba el estado y el `onClick` de `Legend` que lo alternen.
  const [hiddenTimeseriesKeys, setHiddenTimeseriesKeys] = useState<string[]>([]);
  const toggleTimeseriesKey = (key: string) =>
    setHiddenTimeseriesKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  const [hiddenEconomicsKeys, setHiddenEconomicsKeys] = useState<string[]>([]);
  const toggleEconomicsKey = (key: string) =>
    setHiddenEconomicsKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  const [chartSeries, setChartSeries] = useState<Record<string, any>[]>([]);
  const colorFor = useStableCategoricalColor(selectedModel);

  useEffect(() => {
    setTimeCol(timeColumnDefault || TIME_COLUMN_PLACEHOLDER);
  }, [timeColumnDefault]);

  const boundsMin = dateBounds.min;
  const boundsMax = dateBounds.max;

  useEffect(() => {
    const bounds = { min: boundsMin, max: boundsMax };
    setDateRange((prev) => {
      const next = clampRange(prev, bounds, "bounds");
      if (next.start === prev.start && next.end === prev.end) return prev;
      return next;
    });
  }, [boundsMin, boundsMax]);

  const fetchDatasets = useCallback(async () => {
    try {
      const data = await apiFetch<Dataset[]>("/datasets");
      setDatasets(data);
      if (data.length) {
        // Deep link (A10-R2) wins over the store selection (A10-R1), which wins over "first".
        const urlDatasetId = initialParamsRef.current.get("datasetId");
        const preferred =
          (urlDatasetId && data.some((d) => d.id === urlDatasetId) && urlDatasetId) ||
          (storedDatasetId && data.some((d) => d.id === storedDatasetId) && storedDatasetId) ||
          data[0].id;
        setSelectedDataset((prev) => prev || preferred);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? translateApiError(err, tErrors) : t("toasts.loadDatasetsFailed"));
    } finally {
      setInitializing(false);
    }
  }, [t, tErrors, storedDatasetId]);

  useEffect(() => {
    // activeCompanyId hydrates asynchronously (AuthBootstrap fetches /me/memberships and
    // auto-selects the first company) — fetching before it's set sends no X-Company-Id
    // header and the backend 422s. Wait for it, then re-fetch once it's ready.
    if (!activeCompanyId) return;
    fetchDatasets();
  }, [fetchDatasets, activeCompanyId]);

  const fetchDatasetMeta = useCallback(async (datasetId: string) => {
    setTimeColumnDefault(null);
    setDateBounds({ min: null, max: null });
    setDatasetVersion(null);
    try {
      const raw = await apiFetch<any>(`/datasets/${datasetId}/meta`);
      const data = normalizeDatasetMeta(raw);
      setTimeColumnDefault(data.time_column);
      setDatasetVersion(data.version);
      const bounds = { min: data.date_min ?? null, max: data.date_max ?? null };
      setDateBounds(bounds);
      if (!dateRangeInitializedRef.current && (bounds.min || bounds.max)) {
        setDateRange(clampRange({ start: bounds.min, end: bounds.max }, bounds, "bounds"));
        dateRangeInitializedRef.current = true;
      }
    } catch {
      setTimeColumnDefault(null);
    }
  }, []);

  const fetchModels = useCallback(async (datasetId: string) => {
    setModelsLoading(true);
    try {
      const data = await apiFetch<any[]>(`/datasets/${datasetId}/models-with-roles`);
      const normalized: Model[] = data.map((m: any) => ({
        id: m.id,
        name: m.name,
        dataset_id: m.dataset_id,
        role: !m.role || m.role === "none" ? null : m.role,
        r2: m.r2,
        adj_r2: m.adj_r2,
        mae: m.mae,
        rmse: m.rmse,
        mape: m.mape ?? null,
      }));
      const prioritized = normalized
        .filter((m) => m.role && MODEL_ROLES.includes(m.role as ModelRole))
        .sort((a, b) => {
          const roleA = (a.role as ModelRole) || "challenger2";
          const roleB = (b.role as ModelRole) || "challenger2";
          return MODEL_ROLE_ORDER[roleA] - MODEL_ROLE_ORDER[roleB];
        });
      const available = prioritized.length ? prioritized : normalized;
      setModels(available);
      if (!available.length) {
        setSelectedModel("");
        return;
      }
      // Deep link (A10-R2) wins over the store selection (A10-R1), which wins over hero/first.
      const urlModelId = initialParamsRef.current.get("modelId");
      const preferredValid =
        (urlModelId && available.some((m) => m.id === urlModelId) && urlModelId) ||
        (storedModelId && available.some((m) => m.id === storedModelId) && storedModelId) ||
        null;
      const hero = available.find((m) => m.role === "hero");
      setSelectedModel(preferredValid || (hero ? hero.id : available[0].id));
    } catch (err) {
      toast.error(err instanceof ApiError ? translateApiError(err, tErrors) : t("toasts.loadModelsFailed"));
      setModels([]);
      setSelectedModel("");
    } finally {
      setModelsLoading(false);
    }
  }, [t, tErrors, storedModelId]);

  const fetchSummary = useCallback(
    async (modelId: string) => {
      setLoading(true);
      setSummaryError(false);
      try {
        const params = new URLSearchParams({
          include_intercept: String(includeBaseline),
          as_percent: String(asPercent),
        });
        if (dateRange.start) params.set("start_date", dateRange.start);
        if (dateRange.end) params.set("end_date", dateRange.end);
        const data = await apiFetch<Summary>(`/analysis/${modelId}/summary?${params.toString()}`);
        setSummary(data);
      } catch (err) {
        toast.error(err instanceof ApiError ? translateApiError(err, tErrors) : t("toasts.loadSummaryFailed"));
        setSummary(null);
        setSummaryError(true);
      } finally {
        setLoading(false);
      }
    },
    [includeBaseline, asPercent, dateRange.start, dateRange.end, t, tErrors]
  );

  useEffect(() => {
    if (selectedDataset) {
      // Deep link (A10-R2): on the very first run, if the URL carries a date range for this
      // same dataset, seed it and mark it "already initialized" so fetchDatasetMeta's own
      // full-bounds default doesn't clobber it once the bounds arrive.
      const urlDatasetId = initialParamsRef.current.get("datasetId");
      const urlStart = initialParamsRef.current.get("start");
      const urlEnd = initialParamsRef.current.get("end");
      const canApplyUrlRange =
        !urlDateRangeAppliedRef.current &&
        (urlStart || urlEnd) &&
        (!urlDatasetId || urlDatasetId === selectedDataset);
      urlDateRangeAppliedRef.current = true;
      if (canApplyUrlRange) {
        setDateRange({ start: urlStart || null, end: urlEnd || null });
        dateRangeInitializedRef.current = true;
      } else {
        setDateRange({ start: null, end: null });
        setDateBounds({ min: null, max: null });
        dateRangeInitializedRef.current = false;
      }
      setStacked(null);
      setStackedError(null);
      fetchModels(selectedDataset);
      fetchDatasetMeta(selectedDataset);
    }
  }, [selectedDataset, fetchModels, fetchDatasetMeta]);

  useEffect(() => {
    if (selectedModel) {
      fetchSummary(selectedModel);
    } else {
      setSummary(null);
    }
  }, [selectedModel, fetchSummary]);

  // Deep links (A10-R2): keep the URL in sync with the current selection so a shared/copied
  // link reopens Analysis with the same dataset, model, date range, and granularity. Skipped
  // until the initial load settles, so it never overwrites a deep link with empty defaults
  // before fetchDatasets/fetchModels have resolved the URL-provided ids.
  useEffect(() => {
    if (initializing || modelsLoading || !selectedDataset || !selectedModel) return;
    const params = new URLSearchParams();
    params.set("datasetId", selectedDataset);
    params.set("modelId", selectedModel);
    if (dateRange.start) params.set("start", dateRange.start);
    if (dateRange.end) params.set("end", dateRange.end);
    params.set("freq", freq);
    router.replace(`/analysis?${params.toString()}`, { scroll: false });
  }, [initializing, modelsLoading, selectedDataset, selectedModel, dateRange.start, dateRange.end, freq, router]);

  const fetchEconomics = useCallback(
    async (modelId: string) => {
      try {
        const params = new URLSearchParams();
        if (dateRange.start) params.set("start_date", dateRange.start);
        if (dateRange.end) params.set("end_date", dateRange.end);
        const data = await apiFetch<EconomicsSummaryData>(`/economics/${modelId}/summary?${params.toString()}`);
        setEconomics(data);
      } catch {
        setEconomics(null);
      }
    },
    [dateRange.start, dateRange.end]
  );

  useEffect(() => {
    if (selectedModel) {
      fetchEconomics(selectedModel);
    } else {
      setEconomics(null);
    }
  }, [selectedModel, fetchEconomics]);

  useEffect(() => {
    if (!selectedModel) {
      setModelCoefficients([]);
      setModelYMean(null);
      return;
    }
    apiFetch<{ coefficients: ModelCoefficient[]; y_mean?: number | null }>(`/models/${selectedModel}/summary`)
      .then((data) => {
        setModelCoefficients(data.coefficients || []);
        setModelYMean(data.y_mean ?? null);
      })
      .catch(() => {
        setModelCoefficients([]);
        setModelYMean(null);
      });
  }, [selectedModel]);

  // Fase 6/A10-R7: default the comparison model to the best-ranked model other than the one
  // currently selected (prefers a challenger over "none"), reset whenever the dataset or the
  // primary selection changes so a stale pick from another dataset never lingers.
  useEffect(() => {
    const candidates = models.filter((m) => m.id !== selectedModel);
    if (!candidates.length) {
      setCompareModelId("");
      return;
    }
    const best = [...candidates].sort((a, b) => {
      const roleA = a.role && MODEL_ROLE_ORDER[a.role] !== undefined ? MODEL_ROLE_ORDER[a.role] : 99;
      const roleB = b.role && MODEL_ROLE_ORDER[b.role] !== undefined ? MODEL_ROLE_ORDER[b.role] : 99;
      return roleA - roleB;
    })[0];
    setCompareModelId(best.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [models, selectedDataset]);

  useEffect(() => {
    if (!compareModelId) {
      setCompareSummary(null);
      setCompareEconomics(null);
      return;
    }
    setCompareLoading(true);
    const params = new URLSearchParams({ include_intercept: "true", as_percent: "false" });
    if (dateRange.start) params.set("start_date", dateRange.start);
    if (dateRange.end) params.set("end_date", dateRange.end);
    Promise.all([
      apiFetch<Summary>(`/analysis/${compareModelId}/summary?${params.toString()}`),
      apiFetch<EconomicsSummaryData>(
        `/economics/${compareModelId}/summary?${(() => {
          const p = new URLSearchParams();
          if (dateRange.start) p.set("start_date", dateRange.start);
          if (dateRange.end) p.set("end_date", dateRange.end);
          return p.toString();
        })()}`
      ),
    ])
      .then(([s, e]) => {
        setCompareSummary(s);
        setCompareEconomics(e);
      })
      .catch(() => {
        setCompareSummary(null);
        setCompareEconomics(null);
      })
      .finally(() => setCompareLoading(false));
  }, [compareModelId, dateRange.start, dateRange.end]);

  // A5/A6 (Fase 8): reset the detail table's filter/sort whenever the model changes — a stale
  // group filter from the previous model could otherwise hide every row silently.
  useEffect(() => {
    setGroupFilter([]);
    setSubgroupFilter([]);
    setSortColumn(null);
  }, [selectedModel]);

  const readyForStacked = Boolean(selectedModel && timeCol && timeCol !== TIME_COLUMN_PLACEHOLDER);

  const fetchStacked = useCallback(async () => {
    if (!selectedModel || !timeCol || timeCol === TIME_COLUMN_PLACEHOLDER) return;
    setStackedLoading(true);
    setStackedError(null);
    try {
      const params = new URLSearchParams({
        time_col: timeCol,
        freq,
        by: groupBy,
        include_intercept: String(includeBaseline),
        as_percent: String(asPercent),
      });
      if (dateRange.start) params.set("start_date", dateRange.start);
      if (dateRange.end) params.set("end_date", dateRange.end);
      const data = await apiFetch<StackedData>(`/analysis/${selectedModel}/stacked?${params.toString()}`);
      setStacked(data);
    } catch (err) {
      setStacked(null);
      setStackedError(err instanceof ApiError ? translateApiError(err, tErrors) : t("timeseries.error"));
    } finally {
      setStackedLoading(false);
    }
  }, [selectedModel, timeCol, freq, groupBy, includeBaseline, asPercent, dateRange.start, dateRange.end, t, tErrors]);

  const stackDeps = [selectedModel, timeCol, freq, groupBy, includeBaseline, asPercent, dateRange.start, dateRange.end];

  useEffect(() => {
    if (!selectedModel || !timeCol || timeCol === TIME_COLUMN_PLACEHOLDER) return;
    const handle = setTimeout(() => {
      fetchStacked();
    }, 250);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, stackDeps);

  const updateDateField = (field: "start" | "end", rawValue: string) => {
    setDateRange((prev) => {
      const candidate = { ...prev, [field]: rawValue ? rawValue : null };
      const next = clampRange(candidate, dateBounds, field);
      if (next.start === prev.start && next.end === prev.end) return prev;
      return next;
    });
  };

  useEffect(() => {
    const handleBeforePrint = () => setPrintedAt(new Date().toLocaleString());
    window.addEventListener("beforeprint", handleBeforePrint);
    return () => window.removeEventListener("beforeprint", handleBeforePrint);
  }, []);

  const downloadSummary = async () => {
    if (!selectedModel) return;
    const params = new URLSearchParams({
      include_intercept: String(includeBaseline),
      as_percent: String(asPercent),
    });
    if (dateRange.start) params.set("start_date", dateRange.start);
    if (dateRange.end) params.set("end_date", dateRange.end);
    setExportingSummary(true);
    try {
      const blob = await apiFetch<Blob>(`/analysis/${selectedModel}/export/summary.xlsx?${params.toString()}`, {
        responseType: "blob",
      });
      downloadBlob(blob, "analysis-summary.xlsx");
    } catch (err) {
      toast.error(err instanceof ApiError ? translateApiError(err, tErrors) : t("toasts.exportSummaryFailed"));
    } finally {
      setExportingSummary(false);
    }
  };

  const downloadSummaryTable = async () => {
    if (!selectedDataset || !selectedModel) {
      toast.error(t("toasts.selectDatasetAndModel"));
      return;
    }
    const payload: Record<string, unknown> = {
      dataset_id: selectedDataset,
      model_id: selectedModel,
      include_intercept: includeBaseline,
      group_mode: tableView,
    };
    if (dateRange.start) payload.start_date = dateRange.start;
    if (dateRange.end) payload.end_date = dateRange.end;
    setExportingSummaryTable(true);
    try {
      const blob = await apiFetch<Blob>("/analysis/summary/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        responseType: "blob",
      });
      downloadBlob(blob, "summary-table.xlsx");
    } catch (err) {
      toast.error(err instanceof ApiError ? translateApiError(err, tErrors) : t("toasts.exportSummaryTableFailed"));
    } finally {
      setExportingSummaryTable(false);
    }
  };

  const downloadStacked = async () => {
    if (!selectedModel || !timeCol || timeCol === TIME_COLUMN_PLACEHOLDER) return;
    const params = new URLSearchParams({
      time_col: timeCol,
      freq,
      by: groupBy,
      include_intercept: String(includeBaseline),
      as_percent: String(asPercent),
    });
    if (dateRange.start) params.set("start_date", dateRange.start);
    if (dateRange.end) params.set("end_date", dateRange.end);
    setExportingStacked(true);
    try {
      const blob = await apiFetch<Blob>(`/analysis/${selectedModel}/export/stacked.xlsx?${params.toString()}`, {
        responseType: "blob",
      });
      downloadBlob(blob, "stacked.xlsx");
    } catch (err) {
      toast.error(err instanceof ApiError ? translateApiError(err, tErrors) : t("toasts.exportStackedFailed"));
    } finally {
      setExportingStacked(false);
    }
  };

  const timeColumns = useMemo(() => {
    const ds = datasets.find((d) => d.id === selectedDataset);
    return ds ? ds.columns.map((c) => c.name) : [];
  }, [datasets, selectedDataset]);

  const fmtRoi = (value: number | null | undefined) =>
    value === null || value === undefined || !Number.isFinite(value) ? EMPTY_VALUE : `${(value * 100).toFixed(1)}%`;

  const fmtRoas = (value: number | null | undefined) =>
    value === null || value === undefined || !Number.isFinite(value) ? EMPTY_VALUE : `${value.toFixed(2)}x`;

  const percentOfTotal = (value: number | null | undefined) => {
    if (!summary || summary.total_contribution === 0 || value === null || value === undefined) return EMPTY_VALUE;
    return formatChartPercent((value / summary.total_contribution) * 100, 1);
  };

  const fetchEconomicsStacked = useCallback(async () => {
    if (!selectedModel || !readyForStacked) return;
    setEconomicsStackedLoading(true);
    setEconomicsStackedError(null);
    try {
      const params = new URLSearchParams({ time_col: timeCol, freq });
      if (dateRange.start) params.set("start_date", dateRange.start);
      if (dateRange.end) params.set("end_date", dateRange.end);
      const data = await apiFetch<EconomicsStackedData>(`/economics/${selectedModel}/stacked?${params.toString()}`);
      setEconomicsStacked(data);
    } catch (err) {
      setEconomicsStacked(null);
      setEconomicsStackedError(err instanceof ApiError ? translateApiError(err, tErrors) : t("economics.error"));
    } finally {
      setEconomicsStackedLoading(false);
    }
  }, [selectedModel, readyForStacked, timeCol, freq, dateRange.start, dateRange.end, t, tErrors]);

  useEffect(() => {
    const handle = setTimeout(() => {
      fetchEconomicsStacked();
    }, 250);
    return () => clearTimeout(handle);
  }, [fetchEconomicsStacked]);

  useEffect(() => {
    setHighlightedChannel("");
  }, [selectedModel]);

  const economicsChartData = useMemo(() => {
    if (!economicsStacked) return [];
    const selectedSeries = economicsStacked.series.find((s) => s.channel_id === highlightedChannel);
    return economicsStacked.index.map((label, idx) => ({
      period: label,
      investment: economicsStacked.totals.investment[idx],
      revenue: economicsStacked.totals.revenue[idx],
      channel_investment: selectedSeries ? selectedSeries.investment[idx] : undefined,
      channel_revenue: selectedSeries ? selectedSeries.revenue[idx] ?? undefined : undefined,
    }));
  }, [economicsStacked, highlightedChannel]);

  const formatStackedValue = useCallback(
    (value: number | string | null | undefined) => (asPercent ? formatChartPercent(value, 1) : formatChartNumber(value, 0)),
    [asPercent]
  );

  // A03-R3: sort by magnitude (sum of |value| across the whole period) before assigning color,
  // same principle as groupColorMap/proportionSegments below, and fold anything past the
  // categorical slots (5 desde la paleta naawa, B-016) into one real "Otros" series (summed per period) instead of letting
  // `chartColor` silently paint several distinct series the same flat overflow neutral.
  const sortedSeries = useMemo(() => {
    if (!stacked) return [];
    const baseline = stacked.series.filter((s) => isBaselineKey(s.key));
    const rest = stacked.series
      .filter((s) => !isBaselineKey(s.key))
      .map((s) => ({ ...s, magnitude: s.values.reduce((sum, v) => sum + Math.abs(v ?? 0), 0) }))
      .sort((a, b) => b.magnitude - a.magnitude);
    if (rest.length <= MAX_CATEGORICAL_SERIES) return [...baseline, ...rest];
    const kept = rest.slice(0, MAX_CATEGORICAL_SERIES - 1);
    const overflow = rest.slice(MAX_CATEGORICAL_SERIES - 1);
    const otherValues = stacked.index.map((_, idx) => overflow.reduce((sum, s) => sum + (s.values[idx] ?? 0), 0));
    return [...baseline, ...kept, { key: OTHER_SERIES_KEY, values: otherValues }];
  }, [stacked]);

  const groupedSeries = useMemo(() => {
    if (!stacked) return [];
    return stacked.index.map((label, idx) => {
      const row: Record<string, any> = { period: label };
      sortedSeries.forEach((series) => {
        row[series.key] = series.values[idx];
      });
      return row;
    });
  }, [stacked, sortedSeries]);

  useEffect(() => {
    if (!stacked || groupedSeries.length === 0) {
      setChartSeries([]);
      return;
    }
    setChartSeries((prev) => {
      if (prev.length !== groupedSeries.length) return groupedSeries;
      return prev.map((row, idx) => ({ ...row, ...groupedSeries[idx] }));
    });
  }, [stacked, groupedSeries]);

  const stackOffset = viewMode === "stacked" ? "sign" : undefined;

  const yVar = summary?.model?.y_var || "";
  const yVarLabel = summary?.model?.y_var_display_name || yVar;
  const yVarUnit = summary?.model?.y_var_unit ?? null;
  const yVarOrFallback = yVarLabel || t("kpis.targetFallback");

  const nonBaselineGroups = useMemo(
    () => (summary?.groups || []).filter((g: any) => g.group_id && g.group_id !== "baseline"),
    [summary]
  );
  const baselineGroup = summary?.groups.find((g: any) => g.group_id === "baseline");

  // Same two-step pattern as executive-summary/page.tsx: color assignment is keyed off an
  // alphabetically-sorted name list (order-of-appearance-independent, so a group always maps
  // to the same color regardless of which page/chart renders first), while the *display*
  // order below stays sorted by magnitude — a group's color never changes with its rank.
  const groupColorMap = useMemo(() => {
    if (!summary) return {};
    const colorOrder = groupColorOrder(
      nonBaselineGroups.map((g: any) => ({ name: g.group_name || g.group_id || "", isSeasonal: g.is_seasonal, isMedia: g.is_media }))
    );
    return assignCategoricalColors(colorOrder, isDarkTheme);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary, nonBaselineGroups, isDarkTheme]);

  const seriesColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    sortedSeries.forEach((series) => {
      // Baseline and the "Otros" bucket are fixed neutrals, not categorical slots — neither is
      // "un canal" (same rule executive-summary's proportion chart already established).
      // Agrupado por grupo, la serie toma el color del grupo (groupColorMap): el mismo que en la
      // cascada y las tarjetas, no uno por orden de magnitud (B-016: el color sigue a la entidad).
      map[series.key] =
        isBaselineKey(series.key) ? chartContext(isDarkTheme) : series.key === OTHER_SERIES_KEY ? overflowColor(isDarkTheme) : groupColorMap[series.key] ?? colorFor(series.key, isDarkTheme);
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortedSeries, isDarkTheme, groupColorMap]);

  // Proportion bar: one 100%-stacked bar instead of N separate cards/bars — resolves the
  // KPI-grid "holes" the Fase 7 audit flagged (fewer than 4 groups left empty slots).
  const proportionSegments = useMemo(() => {
    if (!summary) return [];
    const segments = [...nonBaselineGroups]
      .sort((a: any, b: any) => Math.abs(b.contribution) - Math.abs(a.contribution))
      .map((g: any) => {
        const key = g.group_name || g.group_id;
        return {
          key,
          name: key,
          percent: g.percent ?? (summary.total_contribution ? (g.contribution / summary.total_contribution) * 100 : 0),
          contribution: g.contribution,
          color: groupColorMap[key] ?? mutedColor,
          // Fase 6/A03-R9: a seasonal group is the floor, not a lever a planner can move.
          actionable: !g.is_seasonal,
        };
      });
    if (baselineGroup) {
      segments.unshift({
        key: BASELINE_KEY,
        name: baselineGroup.group_name || t("proportion.baselineLabel"),
        percent:
          baselineGroup.percent ??
          (summary.total_contribution ? (baselineGroup.contribution / summary.total_contribution) * 100 : 0),
        contribution: baselineGroup.contribution,
        // Fixed neutral, not a categorical slot — "no es un canal en el que se pueda invertir".
        color: mutedColor,
        actionable: false,
      });
    }
    return segments;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary, nonBaselineGroups, baselineGroup, groupColorMap, t]);

  // A4 (Fase 8): same segments driving the proportion bar/KPI cards, fed into the shared
  // waterfall chart extracted from executive-summary/page.tsx — one attribution story, two views.
  const waterfallBaseline = proportionSegments.find((s) => s.key === BASELINE_KEY) ?? null;
  const waterfallSegments = proportionSegments.filter((s) => s.key !== BASELINE_KEY);

  // Fase 6/A06-R9+A08-R8: same "what explains {yVar}" sentence as Executive Summary, shared
  // via lib/insight-text.ts so both pages read the same way.
  const analysisInsight = buildContributionInsight(
    waterfallSegments.map((s) => ({ label: s.name, percent: s.percent })),
    yVarOrFallback,
    t,
    (value) => formatChartPercent(value, 1)
  );

  const hasSubgroups = summary?.subgroups?.some((sg: any) => sg.subgroup_id && sg.subgroup_id !== "baseline") ?? false;

  const tableRows = useMemo(() => {
    if (!summary) return [];
    if (tableView === "group") return summary.groups;
    if (tableView === "group_subgroup") {
      if (hasSubgroups) return summary.subgroups;
      return summary.groups.map((g: any, idx: number) => ({
        subgroup_id: `group-fallback-${g.group_id ?? idx}`,
        subgroup_name: EMPTY_VALUE,
        group_id: g.group_id,
        group_name: g.group_name,
        contribution: g.contribution,
        percent: g.percent,
      }));
    }
    return summary.variables;
  }, [summary, tableView, hasSubgroups]);

  const varMetaMap = useMemo(() => {
    const map = new Map<string, { group_id?: string; subgroup_id?: string }>();
    (summary?.variables || []).forEach((v: any) => map.set(v.name, { group_id: v.group_id, subgroup_id: v.subgroup_id }));
    return map;
  }, [summary]);

  const channelByVariable = useMemo(() => {
    const map = new Map<string, ChannelEconomics>();
    (economics?.channels || []).forEach((ch) => {
      if (ch.proxy_variable && ch.proxy_in_current_model) map.set(ch.proxy_variable, ch);
    });
    return map;
  }, [economics]);

  const unmatchedChannels = useMemo(
    () => (economics?.channels || []).filter((ch) => !ch.proxy_variable || !ch.proxy_in_current_model),
    [economics]
  );

  const highlightedChannelInfo = useMemo(
    () => economics?.channels.find((ch) => ch.id === highlightedChannel) ?? null,
    [economics, highlightedChannel]
  );

  // Folds ROI/ROAS/investment/revenue onto the same contribution rows instead of a separate
  // "Economía" table — variable-grain rows match 1:1 via proxy_variable; group/subgroup-grain
  // rows sum every channel whose proxy variable belongs to that group/subgroup. Channels with no
  // usable proxy still show up (as "unmodeled") so real spend is never silently dropped.
  const enrichedTableRows = useMemo(() => {
    const rows = tableRows as any[];
    if (!economics) return rows;

    if (tableView === "variable") {
      const withEcon = rows.map((row) => {
        const ch = channelByVariable.get(row.name);
        return ch
          ? { ...row, investment: ch.investment, revenue: ch.revenue, roi: ch.roi, roas: ch.roas }
          : { ...row, investment: null, revenue: null, roi: null, roas: null };
      });
      if (unmatchedChannels.length) {
        withEcon.push(
          ...unmatchedChannels.map((ch) => ({
            name: ch.name,
            group_name: t("table.unmodeled"),
            subgroup_name: null,
            contribution: null,
            percent: null,
            investment: ch.investment,
            revenue: ch.revenue,
            roi: ch.roi,
            roas: ch.roas,
          }))
        );
      }
      return withEcon;
    }

    const keyField = tableView === "group_subgroup" && hasSubgroups ? "subgroup_id" : "group_id";
    const byKey = new Map<string, { investment: number; revenue: number }>();
    channelByVariable.forEach((ch, varName) => {
      const meta = varMetaMap.get(varName);
      const key = (keyField === "subgroup_id" ? meta?.subgroup_id : meta?.group_id) || "__other__";
      const agg = byKey.get(key) || { investment: 0, revenue: 0 };
      agg.investment += ch.investment;
      agg.revenue += ch.revenue ?? 0;
      byKey.set(key, agg);
    });
    const withEcon = rows.map((row) => {
      const key = row[keyField] || "__other__";
      const agg = byKey.get(key);
      if (!agg) return { ...row, investment: null, revenue: null, roi: null, roas: null };
      const roi = agg.investment ? (agg.revenue - agg.investment) / agg.investment : null;
      const roas = agg.investment ? agg.revenue / agg.investment : null;
      return { ...row, investment: agg.investment, revenue: agg.revenue, roi, roas };
    });
    if (unmatchedChannels.length) {
      const investment = unmatchedChannels.reduce((sum, ch) => sum + ch.investment, 0);
      withEcon.push({
        group_id: "__unmatched__",
        group_name: t("table.unmodeled"),
        subgroup_id: "__unmatched__",
        subgroup_name: t("table.unmodeled"),
        contribution: null,
        percent: null,
        investment,
        revenue: null,
        roi: null,
        roas: null,
      });
    }
    return withEcon;
  }, [tableRows, tableView, hasSubgroups, channelByVariable, unmatchedChannels, varMetaMap, economics, t]);

  // A5 (Fase 8): multi-select group/subgroup filter for the detail table.
  const availableGroupNames = useMemo(
    () => Array.from(new Set((summary?.groups || []).map((g: any) => g.group_name).filter(Boolean))) as string[],
    [summary]
  );
  const availableSubgroupNames = useMemo(
    () => Array.from(new Set((summary?.subgroups || []).map((sg: any) => sg.subgroup_name).filter(Boolean))) as string[],
    [summary]
  );
  const toggleInFilter = (list: string[], setList: (v: string[]) => void, value: string) => {
    setList(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  };
  const filteredTableRows = useMemo(() => {
    return (enrichedTableRows as any[]).filter((row) => {
      if (groupFilter.length && !groupFilter.includes(row.group_name)) return false;
      if (tableView !== "group" && subgroupFilter.length && !subgroupFilter.includes(row.subgroup_name)) return false;
      return true;
    });
  }, [enrichedTableRows, groupFilter, subgroupFilter, tableView]);

  // A6 (Fase 8): click-to-sort column headers, reusing the shared `Th` component's onSort/
  // sortDirection props so every future sortable table can follow the same pattern.
  const TABLE_COLUMN_ACCESSORS: Record<string, (row: any) => any> = {
    group: (row) => row.group_name,
    subgroup: (row) => row.subgroup_name,
    variable: (row) => row.display_name ?? row.name,
    contribution: (row) => row.contribution,
    percent: (row) => row.percent,
    investment: (row) => row.investment,
    revenue: (row) => row.revenue,
    roi: (row) => row.roi,
    roas: (row) => row.roas,
  };
  const toggleSort = (column: string) => {
    setSortColumn((prev) => {
      if (prev !== column) {
        setSortDirection("desc");
        return column;
      }
      setSortDirection((d) => (d === "desc" ? "asc" : "desc"));
      return column;
    });
  };
  const sortedTableRows = useMemo(() => {
    if (!sortColumn) return filteredTableRows;
    const accessor = TABLE_COLUMN_ACCESSORS[sortColumn];
    const rows = [...filteredTableRows];
    rows.sort((a, b) => {
      const av = accessor(a);
      const bv = accessor(b);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      const cmp = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
      return sortDirection === "asc" ? cmp : -cmp;
    });
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredTableRows, sortColumn, sortDirection]);

  const hasMediaCoefficients = modelCoefficients.some((c) => c.is_media);
  // B-004: carryover needs the fitted adstock decay; every card shares one x-axis length so channels
  // compare at a glance.
  const carryoverCoefficients = useMemo(
    () => modelCoefficients.filter((c) => c.is_media && c.decay != null),
    [modelCoefficients]
  );
  const carryoverPeriods = useMemo(
    () => Math.min(CARRYOVER_MAX_PERIODS, Math.max(CARRYOVER_MIN_PERIODS, ...carryoverCoefficients.map((c) => carryoverReach(c) + 1))),
    [carryoverCoefficients]
  );
  const periodUnit = FREQUENCY_UNIT[datasets.find((d) => d.id === selectedDataset)?.frequency ?? ""] ?? "other";
  const hasEconomicsChannels = Boolean(economics && economics.channels.length > 0);

  // A09-R1/A06-R7 (Fase 8): R² + quality badge, with MAE/RMSE expressed as % of the historical
  // average of {yVar} (`modelYMean`, from `/models/{id}/summary`) so the raw error numbers mean
  // something without knowing the dependent variable's own scale.
  const selectedModelInfo = models.find((m) => m.id === selectedModel);
  const compareModelInfo = models.find((m) => m.id === compareModelId);
  const selectedModelName = selectedModelInfo?.name || t("compare.currentModel");
  const compareModelName = compareModelInfo?.name || EMPTY_VALUE;
  const fitBadge =
    selectedModelInfo?.r2 !== null && selectedModelInfo?.r2 !== undefined
      ? selectedModelInfo.r2 > 0.7
        ? { variant: "success" as const, label: t("kpis.reliable") }
        : { variant: "warning" as const, label: t("kpis.review") }
      : null;
  const relativeError = (value: number | null | undefined) =>
    value != null && modelYMean && Number.isFinite(modelYMean) && modelYMean !== 0
      ? formatChartPercent((Math.abs(value) / Math.abs(modelYMean)) * 100, 1)
      : EMPTY_VALUE;

  const roiValue = economics?.totals.roi ?? null;
  const roiBadge = !economics?.economics_configured
    ? { variant: "neutral" as const, label: t("kpis.notConfigured") }
    : roiValue !== null && Number.isFinite(roiValue)
      ? roiValue > 0
        ? { variant: "success" as const, label: t("kpis.positive") }
        : { variant: "warning" as const, label: t("kpis.negative") }
      : null;

  // B-016/B-020 · «Nota del modelo» (aside verde claro del canvas naawa). Solo describe, sin IA ni
  // recomendaciones (decisión de Sebastián, 2026-12-15): el canal modelado con mayor ROI y el de
  // menor, su parte de la inversión y su saturación (curva Hill en el promedio histórico). Sin
  // economía configurada o sin canales con ROI no se muestra (nunca una nota con «—»).
  const modelNote = (() => {
    if (!economics?.economics_configured) return null;
    const coefByName = new Map(modelCoefficients.map((c) => [c.name, c]));
    const ranked = economics.channels
      .filter((ch) => ch.is_modeled && ch.roi !== null && ch.roi !== undefined && Number.isFinite(ch.roi))
      .map((ch) => ({ ch, sat: ch.proxy_variable ? hillSaturation(coefByName.get(ch.proxy_variable)) : null }))
      .sort((a, b) => (b.ch.roi as number) - (a.ch.roi as number));
    if (ranked.length === 0) return null;
    const fmtSat = (sat: number) => formatChartPercent(sat * 100, 0);
    const best = ranked[0];
    const worst = ranked.length > 1 ? ranked[ranked.length - 1] : null;
    const invShare = formatChartPercent(best.ch.share_of_investment * 100, 0);
    const sentences = [
      best.sat != null
        ? t("modelNote.bestWithSat", { invShare, roi: fmtRoi(best.ch.roi), sat: fmtSat(best.sat) })
        : t("modelNote.best", { invShare, roi: fmtRoi(best.ch.roi) }),
    ];
    if (worst) {
      sentences.push(
        worst.sat != null
          ? t("modelNote.worstWithSat", { name: worst.ch.name, roi: fmtRoi(worst.ch.roi), sat: fmtSat(worst.sat) })
          : t("modelNote.worst", { name: worst.ch.name, roi: fmtRoi(worst.ch.roi) })
      );
    }
    return { title: t("modelNote.titleBest", { name: best.ch.name }), body: sentences.join(" ") };
  })();
  const roiFeatured = Boolean(economics?.economics_configured && roiValue !== null && Number.isFinite(roiValue));

  const tabItems = [
    {
      id: "table",
      label: t("tabs.table"),
      content: (
        <Card className="space-y-4">
          <CardHeader title={t("tabs.table")} />
          <div className="flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <label className="flex items-center gap-2 text-ink">
                <input
                  type="checkbox"
                  checked={includeBaseline}
                  onChange={(e) => setIncludeBaseline(e.target.checked)}
                />
                {t("table.includeBaseline")}
              </label>
              <Select wrapperClassName="w-auto" value={tableView} onChange={(e) => setTableView(e.target.value as any)}>
                <option value="group">{t("table.viewGroup")}</option>
                <option value="group_subgroup">{t("table.viewGroupSubgroup")}</option>
                <option value="variable">{t("table.viewVariable")}</option>
              </Select>
            </div>
            <Button variant="ghost" onClick={downloadSummaryTable} disabled={!summary} loading={exportingSummaryTable}>
              {t("table.export")}
            </Button>
          </div>
          {/* A5 (Fase 8): multi-select filter by group/subgroup, AND-combined. */}
          {(availableGroupNames.length > 1 || (tableView !== "group" && availableSubgroupNames.length > 1)) && (
            <div className="flex flex-wrap items-start gap-x-6 gap-y-2 text-sm no-print">
              {availableGroupNames.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-2xs font-medium uppercase tracking-wide text-muted">{t("table.filterByGroup")}</span>
                  {availableGroupNames.map((name) => (
                    <ToggleChip key={name} active={groupFilter.includes(name)} onClick={() => toggleInFilter(groupFilter, setGroupFilter, name)}>
                      {name}
                    </ToggleChip>
                  ))}
                </div>
              )}
              {tableView !== "group" && availableSubgroupNames.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-2xs font-medium uppercase tracking-wide text-muted">{t("table.filterBySubgroup")}</span>
                  {availableSubgroupNames.map((name) => (
                    <ToggleChip
                      key={name}
                      active={subgroupFilter.includes(name)}
                      onClick={() => toggleInFilter(subgroupFilter, setSubgroupFilter, name)}
                    >
                      {name}
                    </ToggleChip>
                  ))}
                </div>
              )}
            </div>
          )}
          {loading ? (
            <Skeleton className="h-64" />
          ) : summary ? (
            sortedTableRows.length ? (
              <Table wrapperClassName="max-h-[420px] overflow-auto">
                <TableHeader className="sticky top-0 z-10">
                  <TableRow>
                    <Th sortDirection={sortColumn === "group" ? sortDirection : null} onSort={() => toggleSort("group")}>
                      {t("table.colGroup")}
                    </Th>
                    {tableView !== "group" && (
                      <Th sortDirection={sortColumn === "subgroup" ? sortDirection : null} onSort={() => toggleSort("subgroup")}>
                        {t("table.colSubgroup")}
                      </Th>
                    )}
                    {tableView === "variable" && (
                      <Th sortDirection={sortColumn === "variable" ? sortDirection : null} onSort={() => toggleSort("variable")}>
                        {t("table.colVariable")}
                      </Th>
                    )}
                    <Th className="text-right" sortDirection={sortColumn === "contribution" ? sortDirection : null} onSort={() => toggleSort("contribution")}>
                      {t("table.colContribution")}
                    </Th>
                    <Th className="text-right" sortDirection={sortColumn === "percent" ? sortDirection : null} onSort={() => toggleSort("percent")}>
                      {t("table.colPercent")}
                    </Th>
                    {economics && (
                      <>
                        <Th className="text-right" sortDirection={sortColumn === "investment" ? sortDirection : null} onSort={() => toggleSort("investment")}>
                          {t("table.colInvestment")}
                        </Th>
                        <Th className="text-right" sortDirection={sortColumn === "revenue" ? sortDirection : null} onSort={() => toggleSort("revenue")}>
                          {t("table.colRevenue")}
                        </Th>
                        <Th className="text-right" sortDirection={sortColumn === "roi" ? sortDirection : null} onSort={() => toggleSort("roi")}>
                          {t("table.colRoi")}
                        </Th>
                        <Th className="text-right" sortDirection={sortColumn === "roas" ? sortDirection : null} onSort={() => toggleSort("roas")}>
                          {t("table.colRoas")}
                        </Th>
                      </>
                    )}
                  </TableRow>
                </TableHeader>
                <tbody>
                  {sortedTableRows.map((row: any, idx: number) => (
                    <TableRow key={`${row.group_id || row.subgroup_id || row.name}-${idx}`} className="hover:bg-surface-2">
                      <TableCell>{row.group_name || EMPTY_VALUE}</TableCell>
                      {tableView !== "group" && <TableCell>{row.subgroup_name || EMPTY_VALUE}</TableCell>}
                      {tableView === "variable" && (
                        <TableCell className="max-w-[240px] truncate" title={row.display_name ?? row.name}>
                          {row.display_name ?? row.name}
                        </TableCell>
                      )}
                      <TableCell className="text-right tabular-nums">
                        {row.contribution != null ? formatChartNumber(row.contribution, 1) : EMPTY_VALUE}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.percent != null ? formatChartPercent(row.percent, 1) : percentOfTotal(row.contribution)}
                      </TableCell>
                      {economics && (
                        <>
                          <TableCell className="text-right tabular-nums">
                            {row.investment != null ? formatCurrency(row.investment, currency, 0) : EMPTY_VALUE}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.revenue != null ? formatCurrency(row.revenue, currency, 0) : EMPTY_VALUE}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.roi != null ? fmtRoi(row.roi) : EMPTY_VALUE}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.roas != null ? fmtRoas(row.roas) : EMPTY_VALUE}
                          </TableCell>
                        </>
                      )}
                    </TableRow>
                  ))}
                </tbody>
              </Table>
            ) : (
              <EmptyState title={t("table.emptyFiltered")} />
            )
          ) : (
            <EmptyState title={t("table.empty")} />
          )}
        </Card>
      ),
    },
    {
      id: "timeseries",
      label: t("tabs.timeseries"),
      content: (
        <Card className="space-y-4">
          <CardHeader title={t("tabs.timeseries")} />
          <div className="flex flex-wrap items-end gap-3 text-sm no-print">
            <FilterField label={t("timeseries.timeColumn")} className="w-auto">
              <Select wrapperClassName="w-auto" value={timeCol} onChange={(e) => setTimeCol(e.target.value)}>
                <option value={TIME_COLUMN_PLACEHOLDER}>{t("timeseries.timeColumnPlaceholder")}</option>
                {timeColumns.map((col) => (
                  <option key={col} value={col}>
                    {col}
                  </option>
                ))}
              </Select>
            </FilterField>
            <FilterField label={t("timeseries.freq")} className="w-auto">
              <Select wrapperClassName="w-auto" value={freq} onChange={(e) => setFreq(e.target.value as any)}>
                <option value="day">{t("timeseries.freqDay")}</option>
                <option value="week">{t("timeseries.freqWeek")}</option>
                <option value="month">{t("timeseries.freqMonth")}</option>
              </Select>
            </FilterField>
            <FilterField label={t("timeseries.groupBy")} className="w-auto">
              <Select wrapperClassName="w-auto" value={groupBy} onChange={(e) => setGroupBy(e.target.value as any)}>
                <option value="group">{t("timeseries.groupByGroup")}</option>
                <option value="subgroup">{t("timeseries.groupBySubgroup")}</option>
              </Select>
            </FilterField>
            <label className="flex h-control-md items-center gap-2 text-ink">
              <input type="checkbox" checked={asPercent} onChange={(e) => setAsPercent(e.target.checked)} />
              {t("timeseries.percentMode")}
            </label>
            <div className="flex items-center gap-2">
              <span className="text-2xs font-medium uppercase tracking-wide text-muted">{t("timeseries.view")}</span>
              <div className="flex gap-1">
                <ToggleChip active={viewMode === "stacked"} onClick={() => setViewMode("stacked")}>
                  {t("timeseries.viewStacked")}
                </ToggleChip>
                <ToggleChip active={viewMode === "grouped"} onClick={() => setViewMode("grouped")}>
                  {t("timeseries.viewGrouped")}
                </ToggleChip>
              </div>
            </div>
            <Button
              variant="ghost"
              onClick={downloadStacked}
              disabled={!stacked || stackedLoading}
              loading={exportingStacked}
              className="ml-auto"
            >
              {t("timeseries.export")}
            </Button>
          </div>
          {!readyForStacked ? (
            <EmptyState title={t("timeseries.noTimeColumn")} />
          ) : stackedLoading && chartSeries.length === 0 ? (
            <Skeleton className="h-chart-lg" />
          ) : (
            <div className="h-chart-lg overflow-visible pl-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  accessibilityLayer
                  data={chartSeries.length ? chartSeries : [{ period: "" }]}
                  stackOffset={stackOffset}
                  margin={{ top: 10, right: 24, left: 8, bottom: 16 }}
                  onMouseLeave={() => setHighlightedKey(null)}
                  onMouseMove={(state: any) => {
                    const activeKey = state?.activePayload?.[0]?.dataKey;
                    setHighlightedKey(typeof activeKey === "string" ? activeKey : activeKey != null ? String(activeKey) : null);
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={lineColor} />
                  <XAxis dataKey="period" tickMargin={8} tick={{ fill: mutedColor, fontSize: 12 }} axisLine={{ stroke: lineColor }} />
                  <YAxis
                    tickMargin={12}
                    tickFormatter={(value) => formatStackedValue(value)}
                    tick={{ fill: mutedColor, fontSize: 12 }}
                    axisLine={{ stroke: lineColor }}
                    label={{
                      value: asPercent ? t("timeseries.yAxisPercent") : yVarOrFallback,
                      angle: -90,
                      position: "insideLeft",
                      style: { fill: mutedColor, fontSize: 11, textAnchor: "middle" },
                    }}
                  />
                  <Tooltip cursor={{ fill: lineColor, opacity: 0.6 }} content={<StackChartTooltip percentMode={asPercent} onSeriesHover={setHighlightedKey} totalLabel={tCommon("total")} />} />
                  <Legend
                    wrapperStyle={{ fontSize: 12, color: mutedColor, cursor: "pointer" }}
                    formatter={(value: string, entry: any) => (
                      <span style={{ color: mutedColor, opacity: hiddenTimeseriesKeys.includes(entry.dataKey) ? 0.4 : 1 }}>{value}</span>
                    )}
                    onClick={(entry: any) => toggleTimeseriesKey(entry.dataKey)}
                  />
                  {sortedSeries.map((series) => (
                    <Bar
                      key={series.key}
                      dataKey={series.key}
                      name={series.key === OTHER_SERIES_KEY ? t("timeseries.other") : series.key}
                      stackId={viewMode === "stacked" ? "a" : undefined}
                      fill={seriesColorMap[series.key]}
                      stroke={seriesColorMap[series.key]}
                      fillOpacity={highlightedKey && highlightedKey !== series.key ? 0.25 : 1}
                      strokeOpacity={highlightedKey && highlightedKey !== series.key ? 0.4 : 1}
                      hide={hiddenTimeseriesKeys.includes(series.key)}
                      isAnimationActive
                      animationDuration={450}
                      animationEasing="ease-in-out"
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          {stackedError && !stackedLoading && <ErrorText className="text-xs">{t("timeseries.error")}</ErrorText>}
          {!stackedError && !stackedLoading && chartSeries.length === 0 && readyForStacked && (
            <p className="text-sm text-muted">{t("timeseries.empty")}</p>
          )}
        </Card>
      ),
    },
  ];

  if (hasEconomicsChannels) {
    tabItems.push({
      id: "economics",
      label: t("tabs.economics"),
      content: (
        <Card className="space-y-4">
          <CardHeader title={t("economics.title")} subtitle={t("economics.subtitle")} />
          {economics && (
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <span className="text-muted">
                {t("economics.totalInvestment")}: <span className="tabular-nums text-ink">{formatCurrency(economics.totals.investment, currency, 0)}</span>
              </span>
              <span className="text-muted">
                {t("economics.totalRevenue")}: <span className="tabular-nums text-ink">{formatCurrency(economics.totals.revenue, currency, 0)}</span>
              </span>
              <span className="text-muted">
                {t("economics.totalRoi")}: <span className="tabular-nums text-ink">{fmtRoi(economics.totals.roi)}</span>
              </span>
              {highlightedChannelInfo && (
                <>
                  <span className="text-muted">
                    {t("economics.channelInvestment", { name: highlightedChannelInfo.name })}:{" "}
                    <span className="tabular-nums text-ink">{formatCurrency(highlightedChannelInfo.investment, currency, 0)}</span>
                  </span>
                  <span className="text-muted">
                    {t("economics.channelRevenue", { name: highlightedChannelInfo.name })}:{" "}
                    <span className="tabular-nums text-ink">{formatCurrency(highlightedChannelInfo.revenue, currency, 0)}</span>
                  </span>
                  <span className="text-muted">
                    {t("economics.channelRoi", { name: highlightedChannelInfo.name })}:{" "}
                    <span className="tabular-nums text-ink">{fmtRoi(highlightedChannelInfo.roi)}</span>
                  </span>
                </>
              )}
            </div>
          )}
          {!readyForStacked ? (
            <EmptyState title={t("economics.noTimeColumn")} />
          ) : (
            <>
              <FilterField label={t("economics.highlight")} className="w-auto no-print">
                <Select wrapperClassName="min-w-[220px]" value={highlightedChannel} onChange={(e) => setHighlightedChannel(e.target.value)}>
                  <option value="">{t("economics.highlightPlaceholder")}</option>
                  {(economicsStacked?.series || []).map((s) => (
                    <option key={s.channel_id} value={s.channel_id}>
                      {s.channel_name}
                    </option>
                  ))}
                </Select>
              </FilterField>
              {economicsStackedLoading && economicsChartData.length === 0 ? (
                <Skeleton className="h-chart-md" />
              ) : (
                <div className="h-chart-md">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      accessibilityLayer
                      data={economicsChartData}
                      margin={{ top: 10, right: 24, left: 8, bottom: 16 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={lineColor} />
                      <XAxis dataKey="period" tickMargin={8} tick={{ fill: mutedColor, fontSize: 12 }} axisLine={{ stroke: lineColor }} />
                      <YAxis
                        width={80}
                        tickMargin={8}
                        tickFormatter={(v) => formatChartNumber(v, 0)}
                        tick={{ fill: mutedColor, fontSize: 12 }}
                        axisLine={{ stroke: lineColor }}
                        label={{ value: currency, angle: -90, position: "insideLeft", dx: -8, style: { fill: mutedColor, fontSize: 11, textAnchor: "middle" } }}
                      />
                      <Tooltip
                        cursor={{ stroke: lineColor, strokeDasharray: "3 3" }}
                        formatter={(value: number) => formatChartNumber(value, 0)}
                        contentStyle={{ background: surfaceColor, borderColor: lineColor, fontSize: 12 }}
                          itemStyle={{ color: inkColor }}
                          labelStyle={{ color: inkColor }}
                      />
                      <Legend
                        wrapperStyle={{ fontSize: 12, color: mutedColor, cursor: "pointer" }}
                        formatter={(value: string, entry: any) => (
                          <span style={{ color: mutedColor, opacity: hiddenEconomicsKeys.includes(entry.dataKey) ? 0.4 : 1 }}>{value}</span>
                        )}
                        onClick={(entry: any) => toggleEconomicsKey(entry.dataKey)}
                      />
                      <Line
                        type="monotone"
                        dataKey="investment"
                        name={t("economics.seriesInvestmentTotal")}
                        stroke={chartColor(2, isDarkTheme)}
                        dot={false}
                        hide={hiddenEconomicsKeys.includes("investment")}
                      />
                      <Line
                        type="monotone"
                        dataKey="revenue"
                        name={t("economics.seriesRevenueTotal")}
                        stroke={chartColor(0, isDarkTheme)}
                        dot={false}
                        hide={hiddenEconomicsKeys.includes("revenue")}
                      />
                      {highlightedChannel && (
                        <Line
                          type="monotone"
                          dataKey="channel_investment"
                          name={t("economics.seriesInvestmentChannel")}
                          stroke={chartColor(2, isDarkTheme)}
                          strokeDasharray="4 4"
                          dot={false}
                        />
                      )}
                      {highlightedChannel && (
                        <Line
                          type="monotone"
                          dataKey="channel_revenue"
                          name={t("economics.seriesRevenueChannel")}
                          stroke={chartColor(0, isDarkTheme)}
                          strokeDasharray="4 4"
                          dot={false}
                        />
                      )}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
              {economicsStackedError && !economicsStackedLoading && (
                <ErrorText className="text-xs">{t("economics.error")}</ErrorText>
              )}
            </>
          )}
        </Card>
      ),
    });
  }

  if (hasMediaCoefficients) {
    tabItems.push({
      id: "saturation",
      label: t("tabs.saturation"),
      content: (
        <Card className="space-y-4">
          <CardHeader title={t("saturation.title")} subtitle={t("saturation.subtitle")} />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {modelCoefficients
              .filter((c) => c.is_media)
              .map((c) => (
                <SaturationCurveChart
                  key={c.name}
                  coef={c}
                  isDark={isDarkTheme}
                  channel={channelByVariable.get(c.name)}
                  currency={currency}
                  historicalAverageLabel={t("saturation.historicalAverage")}
                  ceilingLabel={t("saturation.ceiling")}
                  xAxisLabel={t("saturation.xAxisLabel")}
                  yAxisLabel={t("saturation.yAxisLabel")}
                  levelTooltipLabel={t("saturation.levelTooltipLabel")}
                  saturationTooltipLabel={t("saturation.saturationTooltipLabel")}
                  saturationCaption={(pct) => t("saturation.saturationCaption", { percent: formatChartPercent(pct, 0) })}
                  investmentCaption={(value, name) => t("saturation.investmentCaption", { value, name })}
                />
              ))}
          </div>
        </Card>
      ),
    });
  }

  if (carryoverCoefficients.length) {
    tabItems.push({
      id: "carryover",
      label: t("tabs.carryover"),
      content: (
        <Card className="space-y-4">
          <CardHeader title={t("carryover.title")} subtitle={t("carryover.subtitle", { unit: periodUnit })} />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {carryoverCoefficients.map((c) => (
              <CarryoverChart
                key={c.name}
                coef={c}
                periods={carryoverPeriods}
                isDark={isDarkTheme}
                xAxisLabel={t("carryover.xAxisLabel", { unit: periodUnit })}
                tooltipLabel={(period) => t("carryover.tooltipPeriod", { unit: periodUnit, period })}
                shareLabel={t("carryover.share")}
                cumulativeLabel={t("carryover.cumulative")}
                decayCaption={t("carryover.decayCaption", { decay: (c.decay ?? 0).toFixed(2) })}
                captions={carryoverCaptions(c, (key, values) => t(`carryover.${key}`, { unit: periodUnit, ...values }))}
              />
            ))}
          </div>
          <p className="text-2xs text-muted">{t("carryover.footnote")}</p>
        </Card>
      ),
    });
  }

  useEffect(() => {
    if (!tabItems.some((item) => item.id === activeTab)) setActiveTab("table");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasEconomicsChannels, hasMediaCoefficients, carryoverCoefficients.length]);

  const showEmptyDatasets = !initializing && datasets.length === 0;
  const showEmptyModel = !initializing && selectedDataset && !modelsLoading && models.length === 0 && !selectedModel;

  return (
    <section className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("eyebrow")}
        className="no-print"
        actions={
          <Button variant="ghost" onClick={() => window.print()} disabled={!summary}>
            <Printer className="mr-2 h-4 w-4" />
            {t("print")}
          </Button>
        }
      />

      <div className="print-only space-y-1 pb-4 border-b border-line">
        <h1 className="text-2xl font-semibold text-ink">{t("title")}</h1>
        <p className="text-sm text-muted">
          {datasets.find((ds) => ds.id === selectedDataset)?.display_name || "Dataset"} · {summary?.model?.name || "Model"} · {yVarLabel}
        </p>
        {(dateRange.start || dateRange.end) && (
          <p className="text-sm text-muted">
            {dateRange.start || EMPTY_VALUE} — {dateRange.end || EMPTY_VALUE}
          </p>
        )}
        {summary && (
          <p className="text-xs text-muted">
            {t("printMeta", {
              r2: selectedModelInfo?.r2 != null ? formatChartPercent(selectedModelInfo.r2 * 100, 1) : EMPTY_VALUE,
              version: datasetVersion ?? EMPTY_VALUE,
            })}
          </p>
        )}
        {printedAt && <p className="text-xs text-muted">{t("printedAt", { value: printedAt })}</p>}
      </div>

      {initializing ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[104px]" />
          ))}
        </div>
      ) : showEmptyDatasets ? (
        <Card>
          <EmptyState
            title={t("noDatasets.title")}
            description={t("noDatasets.description")}
            action={<SecondaryLink href="/datasets">{t("noDatasets.cta")}</SecondaryLink>}
          />
        </Card>
      ) : showEmptyModel ? (
        <Card>
          <EmptyState
            title={t("noModel.title")}
            description={t("noModel.description")}
            action={<SecondaryLink href="/modeling">{t("noModel.cta")}</SecondaryLink>}
          />
        </Card>
      ) : (
        <>
          <FilterBar className="no-print">
            <FilterField label={t("filters.dataset")} className="w-[240px]">
              <Select
                value={selectedDataset}
                onChange={(e) => {
                  setSelectedDataset(e.target.value);
                  setStoredDatasetId(e.target.value);
                }}
              >
                {datasets.map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    {ds.display_name}
                  </option>
                ))}
              </Select>
            </FilterField>
            <FilterField
              label={
                <span className="inline-flex items-center gap-1">
                  {t("filters.model")}
                  <InfoTooltip label={t("filters.model")} content={t("filters.modelRoleTooltip")} />
                </span>
              }
              className="w-[260px]"
            >
              <Select
                value={selectedModel}
                onChange={(e) => {
                  setSelectedModel(e.target.value);
                  setStoredModelId(e.target.value);
                }}
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.role && MODEL_ROLE_LABEL[m.role as ModelRole] ? `${m.name} [${MODEL_ROLE_LABEL[m.role as ModelRole]}]` : m.name}
                  </option>
                ))}
              </Select>
            </FilterField>
            {(dateBounds.min || dateBounds.max) && (
              <FilterField label={t("filters.dateRange")}>
                <div className="flex items-center gap-2">
                  <Input
                    type="date"
                    aria-label={t("filters.dateStart")}
                    style={{ width: 140 }}
                    value={dateRange.start ?? ""}
                    min={dateBounds.min ?? undefined}
                    max={dateBounds.max ?? undefined}
                    onChange={(e) => updateDateField("start", e.target.value)}
                  />
                  <span className="text-muted" aria-hidden>
                    –
                  </span>
                  <Input
                    type="date"
                    aria-label={t("filters.dateEnd")}
                    style={{ width: 140 }}
                    value={dateRange.end ?? ""}
                    min={dateBounds.min ?? undefined}
                    max={dateBounds.max ?? undefined}
                    onChange={(e) => updateDateField("end", e.target.value)}
                  />
                </div>
              </FilterField>
            )}
            <div className="ml-auto flex items-end">
              <Button onClick={downloadSummary} disabled={!summary} loading={exportingSummary}>
                {t("table.export")}
              </Button>
            </div>
          </FilterBar>

          {summaryError ? (
            <Card>
              <EmptyState
                title={t("error.title")}
                action={
                  <Button variant="secondary" onClick={() => fetchSummary(selectedModel)}>
                    {t("error.retry")}
                  </Button>
                }
              />
            </Card>
          ) : (
            <>
              {economics && economics.channels.length > 0 && !economics.economics_configured && (
                <div className="rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn no-print">
                  {t("economicsNotConfigured")}{" "}
                  <Link href="/transform" className="font-medium underline">
                    {t("economicsNotConfiguredLink")}
                  </Link>
                </div>
              )}

              {!loading && <ModelChecks modelId={selectedModel} />}

              {/* Resumen: siempre visible, la vitrina de la tesis (KPIs + proporción por grupo). */}
              <div className="grid grid-cols-2 gap-4 xl:grid-cols-4" aria-busy={loading} aria-live="polite">
                {loading ? (
                  Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[104px]" />)
                ) : (
                  <>
                    {/* B-016: el ROI es «el dato» de la página — tile destacado (grafito + lima) y
                        primero. Sin economía configurada vuelve a ser un tile normal con su badge. */}
                    <StatCard
                      label={t("kpis.roi")}
                      value={economics?.economics_configured ? fmtRoi(roiValue) : EMPTY_VALUE}
                      featured={roiFeatured}
                      icon={<InfoTooltip label={t("kpis.roi")} content={t("kpis.roiTooltip")} />}
                      caption={roiFeatured ? `${t("kpis.roiCaption")} · ${roiBadge?.label ?? ""}` : undefined}
                      trend={!roiFeatured && roiBadge ? <Badge variant={roiBadge.variant}>{roiBadge.label}</Badge> : undefined}
                    />
                    <StatCard
                      label={t("kpis.fit")}
                      value={selectedModelInfo?.r2 != null ? formatChartPercent(selectedModelInfo.r2 * 100, 1) : EMPTY_VALUE}
                      icon={
                        <InfoTooltip
                          label={t("kpis.fit")}
                          content={t("kpis.fitTooltip", {
                            yVar: yVarOrFallback,
                            maeRel: relativeError(selectedModelInfo?.mae),
                            rmseRel: relativeError(selectedModelInfo?.rmse),
                          })}
                        />
                      }
                      trend={fitBadge ? <Badge variant={fitBadge.variant}>{fitBadge.label}</Badge> : undefined}
                    />
                    <StatCard
                      label={t("kpis.totalContribution", { yVar: yVarOrFallback })}
                      value={
                        summary
                          ? `${formatChartNumber(summary.total_contribution, 1)}${yVarUnit ? ` ${yVarUnit}` : ""}`
                          : EMPTY_VALUE
                      }
                      icon={
                        <InfoTooltip
                          label={t("kpis.totalContribution", { yVar: yVarOrFallback })}
                          content={t("kpis.totalContributionTooltip", { yVar: yVarOrFallback })}
                        />
                      }
                    />
                    {/* One card per group instead of a single "Baseline" card — dynamic count
                        (baseline + however many groups this model has), reusing the same
                        `proportionSegments` already computed for the bar below so the numbers
                        and colors can never drift out of sync between the two views. */}
                    {proportionSegments.map((segment) => (
                      <StatCard
                        key={segment.key}
                        label={segment.name}
                        value={formatChartNumber(segment.contribution, 1)}
                        icon={
                          segment.key === BASELINE_KEY ? (
                            <InfoTooltip label={t("kpis.baseline")} content={t("kpis.baselineTooltip")} />
                          ) : (
                            <span
                              className="inline-block h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: segment.color }}
                              aria-hidden
                            />
                          )
                        }
                        trend={<Badge variant="neutral">{formatChartPercent(segment.percent, 1)}</Badge>}
                      />
                    ))}
                    <StatCard
                      label={t("kpis.roas")}
                      value={economics?.economics_configured ? fmtRoas(economics?.totals.roas) : EMPTY_VALUE}
                      icon={<InfoTooltip label={t("kpis.roas")} content={t("kpis.roasTooltip")} />}
                    />
                  </>
                )}
              </div>

              <div className="flex flex-col gap-4 lg:flex-row lg:items-stretch">
              <Card className="min-w-0 space-y-3 lg:flex-[3]">
                <CardHeader as="h2" title={t("proportion.title")} subtitle={t("proportion.subtitle", { yVar: yVarOrFallback })} />
                {analysisInsight && !loading && <p className="text-sm text-ink">{analysisInsight}</p>}
                {loading ? (
                  <Skeleton className="h-chart-md" />
                ) : (
                  <WaterfallChart
                    baseline={waterfallBaseline}
                    segments={waterfallSegments}
                    totalLabel={t("waterfall.totalLabel")}
                    tooltipValueLabel={t("waterfall.tooltipValue")}
                    tooltipPercentLabel={t("waterfall.tooltipPercent")}
                    tooltipDeltaLabel={t("waterfall.tooltipDelta")}
                    emptyLabel={t("proportion.empty")}
                    baselineHint={t("waterfall.baselineHint")}
                    yAxisLabel={t("waterfall.yAxisLabel")}
                    nonActionableLabel={t("waterfall.nonActionableHint")}
                  />
                )}
              </Card>
              {modelNote && !loading && (
                <aside className="flex min-w-0 flex-col gap-3 bg-accent-bg p-6 sm:p-7 lg:flex-[2]">
                  <span className="text-2xs font-medium uppercase tracking-label text-accent">{t("modelNote.eyebrow")}</span>
                  <h3 className="font-sans text-xl font-semibold leading-snug text-ink">{modelNote.title}</h3>
                  <p className="text-base leading-relaxed text-ink-2">{modelNote.body}</p>
                  <Link
                    href="/predict"
                    className="no-print mt-auto pt-2 font-sans text-sm font-semibold text-accent underline decoration-lime decoration-2 underline-offset-4"
                  >
                    {t("modelNote.cta")}
                  </Link>
                </aside>
              )}
              </div>

              {/* Fase 6/A10-R7: comparación compacta hero/challenger — no reemplaza el detalle
                  técnico, solo pone dos modelos lado a lado sin salir de la página. */}
              {models.length > 1 && (
                <Card className="space-y-3 no-print">
                  <CardHeader as="h2" title={t("compare.title")} subtitle={t("compare.subtitle")} />
                  <FilterField label={t("compare.selectLabel")} className="w-[260px]">
                    <Select value={compareModelId} onChange={(e) => setCompareModelId(e.target.value)}>
                      {models
                        .filter((m) => m.id !== selectedModel)
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.role && MODEL_ROLE_LABEL[m.role as ModelRole] ? `${m.name} [${MODEL_ROLE_LABEL[m.role as ModelRole]}]` : m.name}
                          </option>
                        ))}
                    </Select>
                  </FilterField>
                  {compareLoading ? (
                    <Skeleton className="h-32" />
                  ) : (
                    <div className="grid gap-4 sm:grid-cols-2">
                      {[
                        { label: selectedModelName, s: summary, e: economics },
                        { label: compareModelName, s: compareSummary, e: compareEconomics },
                      ].map((side, idx) => {
                        const topGroups = (side.s?.groups || [])
                          .filter((g: any) => g.group_id !== "baseline")
                          .sort((a: any, b: any) => Math.abs(b.contribution) - Math.abs(a.contribution))
                          .slice(0, 3);
                        return (
                          <div key={idx} className="space-y-2 rounded-xl border border-line p-3">
                            <p className="truncate text-sm font-medium text-ink">{side.label || EMPTY_VALUE}</p>
                            <div className="flex justify-between text-sm">
                              <span className="text-muted">{t("compare.totalContribution")}</span>
                              <span className="tabular-nums text-ink">
                                {side.s ? formatChartNumber(side.s.total_contribution, 1) : EMPTY_VALUE}
                              </span>
                            </div>
                            <div className="flex justify-between text-sm">
                              <span className="text-muted">{t("compare.roi")}</span>
                              <span className="tabular-nums text-ink">
                                {side.e?.economics_configured ? fmtRoi(side.e.totals.roi) : EMPTY_VALUE}
                              </span>
                            </div>
                            {topGroups.length > 0 && (
                              <div className="space-y-1 pt-1">
                                <p className="text-2xs uppercase text-muted">{t("compare.topGroups")}</p>
                                {topGroups.map((g: any) => (
                                  <div key={g.group_id} className="flex justify-between text-xs">
                                    <span className="truncate text-muted">{g.group_name || EMPTY_VALUE}</span>
                                    <span className="tabular-nums text-ink">{formatChartPercent(g.percent, 1)}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>
              )}

              {/* Detalle: técnico, oculto hasta que se pide — control explícito de la tesis. */}
              <Disclosure
                title={t("detail.show")}
                toggleLabel={detailOpen ? t("detail.hide") : t("detail.show")}
                subtitle={t("detail.subtitle")}
                open={detailOpen}
                onOpenChange={setDetailOpen}
              >
                <Tabs items={tabItems} active={activeTab} onChange={setActiveTab} />
              </Disclosure>
            </>
          )}
        </>
      )}
    </section>
  );
}

function SaturationCurveChart({
  coef,
  isDark,
  channel,
  currency,
  historicalAverageLabel,
  ceilingLabel,
  xAxisLabel,
  yAxisLabel,
  levelTooltipLabel,
  saturationTooltipLabel,
  saturationCaption,
  investmentCaption,
}: {
  coef: ModelCoefficient;
  isDark: boolean;
  channel?: ChannelEconomics;
  currency: string;
  historicalAverageLabel: string;
  ceilingLabel: string;
  xAxisLabel: string;
  yAxisLabel: string;
  levelTooltipLabel: string;
  saturationTooltipLabel: string;
  saturationCaption: (percent: number) => string;
  investmentCaption: (value: string, name: string) => string;
}) {
  const k = coef.hill_k ?? 0;
  const s = coef.hill_s ?? 1;
  if (!k || !s) return null;
  const rawMean = coef.raw_mean ?? null;
  // Fase 6/A03-R7: when this channel has a resolvable $/unit rate, plot the x-axis in $ instead
  // of the raw predictor's native units — the Hill math itself always runs on raw units (`k`/`s`
  // were fit against those), only the displayed x is rescaled.
  const dollarRate = channel?.dollar_rate ?? null;
  const toDisplayX = (rawX: number) => (dollarRate != null ? rawX * dollarRate : rawX);
  // A03-R4: ceiling/historical-average reference lines are status markers, not distinct
  // categories — use the semantic `warning`/`good` tokens instead of a categorical palette slot
  // (the old code reused categorical red for both, which reads as "problem" for a normal ceiling).
  const statusColors = isDark ? CHART_STATUS_DARK : CHART_STATUS_LIGHT;
  // Domain must cover the operating point too — a channel used well past 4×K would otherwise
  // push `raw_mean` off the plotted range and silently drop the reference line/dot (recharts
  // does not auto-extend a `type="number"` axis to fit ReferenceLine/ReferenceDot coordinates).
  const rawDomainMax = Math.max(k * 4, (rawMean ?? 0) * 1.15);
  const domainMax = toDisplayX(rawDomainMax);
  const points = Array.from({ length: 61 }, (_, i) => {
    const rawX = (rawDomainMax * i) / 60;
    const xs = Math.pow(rawX, s);
    const ks = Math.pow(k, s);
    return { x: toDisplayX(rawX), y: xs / (ks + xs || 1) };
  });
  const displayMean = rawMean != null ? toDisplayX(rawMean) : null;
  const operatingY = hillSaturation(coef);
  return (
    <div className="space-y-1">
      <p className="truncate text-xs font-medium text-ink" title={coef.name}>
        {coef.name}
      </p>
      <ResponsiveContainer width="100%" height={180}>
        <LineChart accessibilityLayer data={points} margin={{ top: 14, right: 8, bottom: 4, left: 6 }}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
          <XAxis
            dataKey="x"
            type="number"
            domain={[0, domainMax]}
            tick={{ fontSize: 10 }}
            tickFormatter={(v) => formatChartNumber(v, 0)}
            label={{ value: dollarRate != null ? currency : xAxisLabel, position: "insideBottom", offset: -2, style: { fontSize: 10 } }}
          />
          <YAxis
            domain={[0, 1]}
            tick={{ fontSize: 10 }}
            tickFormatter={(v) => formatChartPercent(Number(v) * 100, 0)}
            label={{ value: yAxisLabel, angle: -90, position: "insideLeft", style: { fontSize: 10, textAnchor: "middle" } }}
          />
          <Tooltip
            itemStyle={{ color: chartChrome(isDark).ink }}
            labelStyle={{ color: chartChrome(isDark).ink }}
            contentStyle={{ background: chartChrome(isDark).surface, borderColor: chartChrome(isDark).line, fontSize: 12 }}
            formatter={(v: number) => [formatChartPercent(v * 100, 1), saturationTooltipLabel]}
            labelFormatter={(v: number) => `${levelTooltipLabel}: ${formatChartNumber(v, 1)}`}
          />
          <Line type="monotone" dataKey="y" stroke={chartColor(0, isDark)} dot={false} strokeWidth={2} />
          <ReferenceLine
            y={1}
            stroke={statusColors.warning}
            strokeDasharray="2 2"
            label={{ value: ceilingLabel, fontSize: 10, position: "insideTopRight" }}
          />
          {displayMean != null && (
            <ReferenceLine
              x={displayMean}
              // Referencia, no estado: en gris de contexto para no competir con la curva (verde).
              stroke={chartContext(isDark)}
              strokeDasharray="4 4"
              // "insideBottomLeft" (not Right): the label's left edge anchors at the line and
              // extends rightward. `rawMean` sits well left of `domainMax` (domain padding is
              // `k * 4`), so this reliably has more room than anchoring the label's right edge
              // at the line — which clipped against the chart's left boundary when a channel's
              // historical average was close to x=0.
              label={{ value: historicalAverageLabel, fontSize: 10, position: "insideBottomLeft" }}
            />
          )}
          {displayMean != null && operatingY != null && (
            <ReferenceDot x={displayMean} y={operatingY} r={4} fill={chartColor(0, isDark)} stroke={chartColor(0, isDark)} />
          )}
        </LineChart>
      </ResponsiveContainer>
      <div className="space-y-0.5">
        {operatingY != null && <p className="text-2xs text-muted">{saturationCaption(operatingY * 100)}</p>}
        {channel && (
          <p className="text-2xs text-muted">
            {investmentCaption(formatCurrency(channel.investment, currency, 0), channel.name)}
          </p>
        )}
      </div>
    </div>
  );
}

// B-004 — carryover (adstock) of one period's investment. The fitted transform is
// lag -> geometric adstock normalized by (1 - decay) (services/media_transform.py), so a unit
// invested in period 0 acts with weight (1 - decay) * decay^(i - lag) in period i >= lag, and the
// weights add up to 1: each bar is the share of that investment's (pre-saturation) effect that
// lands in that period.
const CARRYOVER_MIN_PERIODS = 8;
const CARRYOVER_MAX_PERIODS = 30;
const FREQUENCY_UNIT: Record<string, "day" | "week" | "month"> = { daily: "day", weekly: "week", monthly: "month" };

function carryoverWeight(coef: ModelCoefficient, period: number): number {
  const decay = coef.decay ?? 0;
  const lag = coef.lag ?? 0;
  if (period < lag) return 0;
  return (1 - decay) * Math.pow(decay, period - lag);
}

/** First period (0 = the investment's own) by which `share` of the effect has landed. */
function carryoverPeriodFor(coef: ModelCoefficient, share: number): number {
  const decay = coef.decay ?? 0;
  const lag = coef.lag ?? 0;
  if (decay <= 0) return lag;
  // cumulative after k periods past the lag = 1 - decay^(k + 1)
  return lag + Math.max(0, Math.ceil(Math.log(1 - share) / Math.log(decay) - 1 - 1e-9));
}

function carryoverReach(coef: ModelCoefficient): number {
  return carryoverPeriodFor(coef, 0.95);
}

function carryoverCaptions(
  coef: ModelCoefficient,
  t: (key: string, values?: Record<string, string | number>) => string
): string[] {
  const decay = coef.decay ?? 0;
  const lag = coef.lag ?? 0;
  if (decay <= 0) {
    return [lag > 0 ? t("allAfterLag", { lag }) : t("allSamePeriod")];
  }
  const lines: string[] = [];
  if (lag > 0) lines.push(t("startsAfter", { lag }));
  lines.push(t("halfAndMost", { half: carryoverPeriodFor(coef, 0.5), most: carryoverPeriodFor(coef, 0.95) }));
  return lines;
}

function CarryoverChart({
  coef,
  periods,
  isDark,
  xAxisLabel,
  tooltipLabel,
  shareLabel,
  cumulativeLabel,
  decayCaption,
  captions,
}: {
  coef: ModelCoefficient;
  periods: number;
  isDark: boolean;
  xAxisLabel: string;
  tooltipLabel: (period: number) => string;
  shareLabel: string;
  cumulativeLabel: string;
  decayCaption: string;
  captions: string[];
}) {
  const halfPeriod = carryoverPeriodFor(coef, 0.5);
  let cumulative = 0;
  const data = Array.from({ length: periods }, (_, period) => {
    const share = carryoverWeight(coef, period);
    cumulative += share;
    return { period, share, cumulative };
  });
  const chrome = chartChrome(isDark);
  // Highlight up to the half-effect period (the first half of the effect), context gray after.
  const highlight = chartHighlight(isDark);
  const context = chartContext(isDark);
  return (
    <div className="space-y-1">
      <p className="truncate text-xs font-medium text-ink" title={coef.name}>
        {coef.name}
      </p>
      <ResponsiveContainer width="100%" height={180}>
        <BarChart accessibilityLayer data={data} margin={{ top: 14, right: 8, bottom: 4, left: 6 }}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.2} vertical={false} />
          <XAxis
            dataKey="period"
            tick={{ fontSize: 10 }}
            interval="preserveStartEnd"
            label={{ value: xAxisLabel, position: "insideBottom", offset: -2, style: { fontSize: 10 } }}
          />
          <YAxis
            domain={[0, (max: number) => Math.min(1, Math.max(max, 0.05))]}
            tick={{ fontSize: 10 }}
            tickFormatter={(v) => formatChartPercent(Number(v) * 100, 0)}
          />
          <Tooltip
            cursor={{ fill: chrome.line, opacity: 0.4 }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const row = payload[0].payload as (typeof data)[number];
              return (
                <div className="border border-line bg-surface px-3 py-2 text-xs">
                  <div className="mb-1 font-semibold text-ink">{tooltipLabel(row.period)}</div>
                  <div className="flex justify-between gap-4 text-muted">
                    <span>{shareLabel}</span>
                    <span className="tabular-nums text-ink">{formatChartPercent(row.share * 100, 1)}</span>
                  </div>
                  <div className="flex justify-between gap-4 text-muted">
                    <span>{cumulativeLabel}</span>
                    <span className="tabular-nums text-ink">{formatChartPercent(row.cumulative * 100, 0)}</span>
                  </div>
                </div>
              );
            }}
          />
          <Bar dataKey="share" isAnimationActive={false}>
            {data.map((row) => (
              <Cell key={row.period} fill={row.period <= halfPeriod ? highlight : context} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <div className="space-y-0.5">
        {captions.map((line) => (
          <p key={line} className="text-2xs text-muted">
            {line}
          </p>
        ))}
        <p className="text-2xs text-muted">{decayCaption}</p>
      </div>
    </div>
  );
}

type CustomTooltipProps = TooltipProps<number, string> & {
  percentMode: boolean;
  onSeriesHover?: (key: string | null) => void;
  totalLabel: string;
};

const StackChartTooltip: React.FC<CustomTooltipProps> = ({ active, payload, label, percentMode, onSeriesHover, totalLabel }) => {
  const isEmpty = !active || !payload || payload.length === 0;

  // Clearing the parent's highlight is a setState on AnalysisPage; doing it in the render
  // body triggered React's "Cannot update a component while rendering a different component"
  // warning. It has to happen after commit.
  useEffect(() => {
    if (isEmpty) onSeriesHover?.(null);
  }, [isEmpty, onSeriesHover]);

  if (isEmpty) return null;

  const total = payload!.reduce((sum, entry) => sum + (entry.value ?? 0), 0);

  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 shadow-[var(--shadow-soft)]">
      <div className="mb-1 text-xs font-semibold text-ink">{label}</div>
      <div className="space-y-1">
        {payload!.map((entry) => {
          const key = entry.dataKey?.toString() ?? "";
          const value = entry.value ?? 0;
          const pct = total ? (value / total) * 100 : 0;
          return (
            <div key={key} className="flex items-center justify-between gap-4 text-xs text-ink">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded" style={{ backgroundColor: entry.color || entry.fill }} />
                {entry.name ?? key}
              </span>
              <span className="tabular-nums font-medium">
                {formatChartNumber(value, 2)}
                {percentMode && ` (${formatChartPercent(pct, 1)})`}
              </span>
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between gap-4 border-t border-line pt-1 text-xs font-semibold text-ink">
        <span>{totalLabel}</span>
        <span className="tabular-nums">
          {formatChartNumber(total, 2)}
          {percentMode && " (100%)"}
        </span>
      </div>
    </div>
  );
};
