"use client";

import React, { useCallback } from "react";
import { ArrowRightToLine } from "lucide-react";

import { Table, TableHeader, TableRow, Th, TableCell } from "@/components/ui/table";
import type { MultipliersMap, AbsoluteValuesMap } from "@/components/predict/ScenarioSheetGlide";
import { formatNumber, parseNumericInput } from "@/lib/format";
import { NumberInput } from "@/components/ui/number-input";

type ScenarioVariable = {
  name: string;
  displayName?: string;
  baselineMean: number;
  baselineByPeriod?: Record<string, number>;
  dollarRate?: number | null;
  group?: string | null;
};

export type ScenarioSheetTableProps = {
  variables: ScenarioVariable[];
  periods: string[];
  multipliers: MultipliersMap;
  absoluteValues?: AbsoluteValuesMap;
  editMode?: "units" | "dollars";
  onMultipliersChange: (next: MultipliersMap, nextAbsolute?: AbsoluteValuesMap) => void;
  groupColumnLabel?: string;
  variableColumnLabel?: string;
  totalColumnLabel?: string;
  totalRowLabel?: string;
  fillRightLabel?: string;
  // Called when a typed value was discarded for not being a valid number, so the caller can
  // surface a toast instead of the previous silent no-op.
  onInvalidInput?: (count: number) => void;
  // B-008: false for spend/media variables — a negative value is rejected like a non-number
  // (reported through onInvalidInput), matching the backend's NEGATIVE_MEDIA_VALUE check.
  allowNegative?: boolean;
};

const cloneMultipliers = (source: MultipliersMap) => {
  const clone: MultipliersMap = {};
  Object.entries(source || {}).forEach(([variable, periods]) => {
    clone[variable] = { ...periods };
  });
  return clone;
};

const cloneAbsolute = (source?: AbsoluteValuesMap) => {
  const clone: AbsoluteValuesMap = {};
  Object.entries(source || {}).forEach(([variable, periods]) => {
    clone[variable] = { ...periods };
  });
  return clone;
};

function baselineForPeriod(variable: ScenarioVariable, period: string): number {
  const perPeriod = variable.baselineByPeriod?.[period];
  if (perPeriod != null && Number.isFinite(perPeriod)) return perPeriod;
  return Number.isFinite(variable.baselineMean) ? variable.baselineMean : 0;
}

// Raw (native-unit) value for a cell — this is always what's actually sent to the backend as a
// PeriodValue, regardless of which unit the grid currently displays.
function rawValue(
  variable: ScenarioVariable,
  period: string,
  multipliers: MultipliersMap,
  absoluteValues?: AbsoluteValuesMap
): number {
  const override = absoluteValues?.[variable.name]?.[period];
  if (override != null && Number.isFinite(override)) return override;
  const baseline = baselineForPeriod(variable, period);
  const multiplier = multipliers[variable.name]?.[period] ?? 1;
  return baseline * multiplier;
}

function toDisplay(variable: ScenarioVariable, raw: number, editMode: "units" | "dollars"): number {
  if (editMode === "dollars" && variable.dollarRate) return raw * variable.dollarRate;
  return raw;
}

function toRaw(variable: ScenarioVariable, display: number, editMode: "units" | "dollars"): number {
  if (editMode === "dollars" && variable.dollarRate) return display / variable.dollarRate;
  return display;
}


// Accessible, real-DOM equivalent of ScenarioSheetGlide's <canvas> grid — rendered below the
// `lg` breakpoint (see predict/page.tsx): a canvas grid is invisible to screen readers and
// awkward to edit on touch (docs/DIRECCION-VISUAL.md Fase 7.7). Same absolute-value editing
// contract (`onMultipliersChange`) as the Glide grid, so the two are interchangeable to the caller.
export default function ScenarioSheetTable({
  variables,
  periods,
  multipliers,
  absoluteValues,
  editMode = "units",
  onMultipliersChange,
  groupColumnLabel = "Group",
  variableColumnLabel = "Variable",
  totalColumnLabel = "Total",
  totalRowLabel = "Total",
  fillRightLabel = "Fill right",
  onInvalidInput,
  allowNegative = true,
}: ScenarioSheetTableProps) {
  // Writes one or more periods for a single variable in ONE `onMultipliersChange` call.
  // `commitCell`/`fillRight` must never call this in a per-period loop — each call replaces
  // the caller's state wholesale (see predict/page.tsx::handleGridMultipliersChange), so N
  // sequential calls derived from the same stale `multipliers`/`absoluteValues` snapshot would
  // only have the LAST one survive, silently discarding the others (this is exactly the bug
  // "fill right" had before this comment was written — confirmed via Playwright QA).
  const writeRawBatch = useCallback(
    (variable: ScenarioVariable, updates: { period: string; rawValue: number }[]) => {
      if (!updates.length) return;
      const nextMultipliers = cloneMultipliers(multipliers);
      const nextAbsolute = cloneAbsolute(absoluteValues);
      const multiplierEntry = { ...(nextMultipliers[variable.name] ?? {}) };
      const absoluteEntry = { ...(nextAbsolute[variable.name] ?? {}) };
      updates.forEach(({ period, rawValue: parsedRaw }) => {
        const baseline = baselineForPeriod(variable, period);
        const safeBaseline = baseline > 0 ? baseline : 1;
        multiplierEntry[period] = baseline === 0 ? 0 : Number((parsedRaw / safeBaseline).toFixed(6));
        absoluteEntry[period] = Number(parsedRaw.toFixed(2));
      });
      nextMultipliers[variable.name] = multiplierEntry;
      nextAbsolute[variable.name] = absoluteEntry;
      onMultipliersChange(nextMultipliers, nextAbsolute);
    },
    [absoluteValues, multipliers, onMultipliersChange]
  );

  const commitCell = useCallback(
    (variable: ScenarioVariable, period: string, rawInput: string) => {
      // El texto en edición vive en cada <NumberInput> (con separador de miles); aquí solo se
      // interpreta al salir de la celda.
      if (rawInput.trim() === "") return;
      // Strips thousands separators/currency symbols (e.g. "$5,000.00") so pasting a
      // formatted value into the cell doesn't silently fail — see lib/format.ts.
      const parsedDisplay = parseNumericInput(rawInput);
      if (!Number.isFinite(parsedDisplay) || (!allowNegative && parsedDisplay < 0)) {
        onInvalidInput?.(1);
        return;
      }
      writeRawBatch(variable, [{ period, rawValue: toRaw(variable, parsedDisplay, editMode) }]);
    },
    [editMode, onInvalidInput, writeRawBatch, allowNegative]
  );

  const fillRight = useCallback(
    (variable: ScenarioVariable) => {
      if (!periods.length) return;
      const sourceRaw = rawValue(variable, periods[0], multipliers, absoluteValues);
      writeRawBatch(
        variable,
        periods.slice(1).map((period) => ({ period, rawValue: sourceRaw }))
      );
    },
    [absoluteValues, multipliers, periods, writeRawBatch]
  );

  return (
    <Table wrapperClassName="max-h-[480px] overflow-auto">
      <TableHeader className="sticky top-0 z-10">
        <TableRow>
          <Th>{groupColumnLabel}</Th>
          <Th>{variableColumnLabel}</Th>
          {periods.map((period) => (
            <Th key={period} className="whitespace-nowrap text-right">
              {period}
            </Th>
          ))}
          <Th className="whitespace-nowrap text-right">{totalColumnLabel}</Th>
          <Th className="whitespace-nowrap text-right" />
        </TableRow>
      </TableHeader>
      <tbody>
        {variables.map((variable) => {
          let rowTotal = 0;
          return (
            <TableRow key={variable.name} className="hover:bg-surface-2">
              <TableCell className="whitespace-nowrap text-muted">{variable.group || "Other"}</TableCell>
              <TableCell className="whitespace-nowrap font-medium">{variable.displayName ?? variable.name}</TableCell>
              {periods.map((period) => {
                const display = toDisplay(variable, rawValue(variable, period, multipliers, absoluteValues), editMode);
                rowTotal += display;
                return (
                  <TableCell key={period} className="p-1">
                    <NumberInput
                      aria-label={`${variable.name} — ${period}`}
                      value={Math.round(display * 100) / 100}
                      allowNegative
                      onBlur={(event) => commitCell(variable, period, event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.currentTarget.blur();
                      }}
                      className="!h-control-sm !w-28 bg-transparent !px-2 text-right tabular-nums"
                    />
                  </TableCell>
                );
              })}
              <TableCell className="whitespace-nowrap text-right text-sm font-medium tabular-nums">
                {formatNumber(rowTotal, 2)}
              </TableCell>
              <TableCell className="whitespace-nowrap text-right">
                <button
                  type="button"
                  aria-label={`${fillRightLabel} — ${variable.name}`}
                  title={fillRightLabel}
                  onClick={() => fillRight(variable)}
                  className="rounded p-1 text-muted transition hover:text-ink"
                >
                  <ArrowRightToLine className="h-3.5 w-3.5" />
                </button>
              </TableCell>
            </TableRow>
          );
        })}
      </tbody>
      {variables.length > 0 && (
        <tfoot>
          <TableRow className="border-t border-line font-medium">
            <TableCell className="whitespace-nowrap text-muted" />
            <TableCell className="whitespace-nowrap">{totalRowLabel}</TableCell>
            {periods.map((period) => {
              const periodTotal = variables.reduce(
                (sum, variable) => sum + toDisplay(variable, rawValue(variable, period, multipliers, absoluteValues), editMode),
                0
              );
              return (
                <TableCell key={period} className="whitespace-nowrap text-right text-sm tabular-nums">
                  {formatNumber(periodTotal, 2)}
                </TableCell>
              );
            })}
            <TableCell className="whitespace-nowrap text-right text-sm tabular-nums">
              {formatNumber(
                variables.reduce(
                  (sum, variable) =>
                    sum +
                    periods.reduce(
                      (rowSum, period) => rowSum + toDisplay(variable, rawValue(variable, period, multipliers, absoluteValues), editMode),
                      0
                    ),
                  0
                ),
                2
              )}
            </TableCell>
            <TableCell />
          </TableRow>
        </tfoot>
      )}
    </Table>
  );
}
