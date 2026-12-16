import calendar
import io
import json
import uuid
from collections import defaultdict
import re
from datetime import date, timedelta
from typing import Dict

import numpy as np
import pandas as pd
import statsmodels.api as sm
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, Body
from fastapi.responses import StreamingResponse
from sqlmodel import Session, select

from ..auth import CurrentMembership, get_current_membership, require_write_access
from ..db import get_session
from ..errors import api_error
from ..models import Scenario, Model, utcnow
from ..routers.analysis import _fit_from_model, _group_maps
from ..routers.economics import _load_channels, _load_conversion_settings
from ..services.economics import parse_channel_config, resolve_channel_dollar_rate, resolve_conversion_scalars
from ..services.media_transform import apply_media_transform
from ..services.model_fit import load_transform_params, resolve_seasonal_flags
from ..tenancy import get_scoped
from ..utils.excel import excel_response
from ..utils.variable_labels import channel_label_map, resolve_label, resolve_unit, variable_label_map
from ..schemas import (
    Adjustment,
    SimulationRequest,
    ScenarioCreate,
    ScenarioUpdate,
    ScenarioPreviewRequest,
    ScenarioAssumptionsExportRequest,
    ScenarioProjectedExportRequest,
    ScenarioOut,
    ScenarioSummary,
    ScenarioSeriesPoint,
    ScenarioHistoryPoint,
    ScenarioTimeseriesResponse,
    ScenarioTimeseriesSlice,
    ScenarioChannelEconomics,
    ScenarioEconomics,
    ContributionSlice,
    PeriodValue,
)


router = APIRouter()


def _compute_contributions(session: Session, model_id: str, company_id: str, adjustments: dict[str, float]):
    m, ds, work, X, Xc, y, params, raw_df = _fit_from_model(session, model_id, company_id)
    var_map, sg_map, g_map = _group_maps(session, ds.id, company_id)
    ch_label_map = channel_label_map(session, ds.id, company_id)
    var_label_map = variable_label_map(session, ds.id, company_id)
    transform_params = load_transform_params(session, m.id, company_id)

    contrib_rows = []
    group_totals: Dict[str, float] = {}
    subgroup_totals: Dict[str, float] = {}

    # Fase 5/P8: $-per-unit rate for whichever variables are an InvestmentChannel's proxy, so the
    # Predict grid can offer a $ investment editing mode alongside raw units — same resolution as
    # the budget optimizer/scenario economics (services/economics.py), just keyed by variable name.
    dollar_rate_by_variable: Dict[str, float] = {}
    for channel in _load_channels(session, company_id, ds.id):
        if not channel.proxy_variable:
            continue
        rate = resolve_channel_dollar_rate(channel, parse_channel_config(channel))
        if rate is not None:
            dollar_rate_by_variable[channel.proxy_variable] = rate

    media_names = _media_variable_names(session, ds.id, company_id, transform_params)

    UNASSIGNED = "_unassigned_"

    for name in X.columns:
        coef = float(params.get(name, 0.0))
        mult = float(adjustments.get(name, 1.0))
        # Raw historical mean, not the transformed X — the frontend grid seeds its editable
        # cells from `baseline_mean` and expects/sends values in the variable's natural scale,
        # never the already-adstocked/saturated one (matches `_compute_plan`/`_scenario_matrix`
        # below, which already do this correctly).
        mean = float(pd.to_numeric(work[name], errors="coerce").fillna(0.0).mean())
        media_params = transform_params.get(name)
        if media_params is not None:
            # Adjust the RAW spend series (never the already-adstocked/saturated one), then
            # re-run the transform over the whole adjusted series before averaging —
            # matches how a flat "what if spend were X% different" reads for a media channel.
            raw_adjusted = pd.to_numeric(work[name], errors="coerce").fillna(0.0).to_numpy(dtype=float) * mult
            transformed_adjusted = apply_media_transform(
                raw_adjusted, media_params.decay, media_params.hill_k, media_params.hill_s, media_params.lag
            )
            adjusted_mean = float(np.mean(transformed_adjusted)) if transformed_adjusted.size else 0.0
        else:
            adjusted_mean = float((pd.to_numeric(X[name], errors="coerce").fillna(0.0) * mult).mean())
        contribution = coef * adjusted_mean
        mapping = var_map.get(name, {})
        sg_id = mapping.get("subgroup_id")
        gid = mapping.get("group_id")
        sg = sg_map.get(sg_id) if sg_id else None
        g = g_map.get(gid) if gid else (g_map.get(sg.group_id) if sg else None)
        contrib_rows.append({
            "name": name,
            "display_name": resolve_label(name, ch_label_map, var_label_map),
            "unit": resolve_unit(name, var_label_map),
            "coef": coef,
            "baseline_mean": mean,
            "multiplier": mult,
            "adjusted_mean": adjusted_mean,
            "contribution": contribution,
            "group_id": g.id if g else None,
            "group_name": g.name if g else None,
            "subgroup_id": sg.id if sg else None,
            "subgroup_name": sg.name if sg else None,
            "dollar_rate": dollar_rate_by_variable.get(name),
            # B-022: spend-like variables add up over time (a month's value = sum of its weeks);
            # everything else is a level. Drives how Predict's frequency conversion regrids them.
            "is_additive": name in media_names,
        })
        if sg:
            subgroup_totals[sg.id] = subgroup_totals.get(sg.id, 0.0) + contribution
            grp_id = g.id if g else sg.group_id
            if grp_id:
                group_totals[grp_id] = group_totals.get(grp_id, 0.0) + contribution
            else:
                group_totals[UNASSIGNED] = group_totals.get(UNASSIGNED, 0.0) + contribution
        elif g:
            group_totals[g.id] = group_totals.get(g.id, 0.0) + contribution
        else:
            subgroup_totals[UNASSIGNED] = subgroup_totals.get(UNASSIGNED, 0.0) + contribution
            group_totals[UNASSIGNED] = group_totals.get(UNASSIGNED, 0.0) + contribution

    intercept = float(params.get('const', 0.0))
    total = float(sum(r["contribution"] for r in contrib_rows) + intercept)

    group_rows = []
    for gid, val in group_totals.items():
        if gid == UNASSIGNED:
            group_rows.append({"group_id": None, "group_name": "Unassigned", "contribution": float(val)})
        else:
            group_rows.append({
                "group_id": gid,
                "group_name": g_map[gid].name if gid in g_map else None,
                "contribution": float(val),
            })

    subgroup_rows = []
    for sid, val in subgroup_totals.items():
        if sid == UNASSIGNED:
            subgroup_rows.append({"subgroup_id": None, "subgroup_name": "Unassigned", "group_id": None, "group_name": None, "contribution": float(val)})
        else:
            subgroup_rows.append({
                "subgroup_id": sid,
                "subgroup_name": sg_map[sid].name if sid in sg_map else None,
                "group_id": sg_map[sid].group_id if sid in sg_map else None,
                "group_name": g_map.get(sg_map[sid].group_id).name if (sid in sg_map and sg_map[sid].group_id in g_map) else None,
                "contribution": float(val),
            })

    return {
        "model": {
            "id": m.id,
            "name": m.name,
            "dataset_id": m.dataset_id,
            "y_var": m.y_var,
            "y_var_display_name": resolve_label(m.y_var, ch_label_map, var_label_map),
            "y_var_unit": resolve_unit(m.y_var, var_label_map),
            "x_vars": json.loads(m.x_vars_json),
            **_observed_range(ds, work, raw_df),
        },
        "intercept": intercept,
        "total": total,
        "variables": contrib_rows,
        "groups": group_rows,
        "subgroups": subgroup_rows,
    }


OTHER_KEY = "__other__"
BASELINE_KEY = "__baseline__"


def _add_months(value: date, months: int) -> date:
    month = value.month - 1 + months
    year = value.year + month // 12
    month = month % 12 + 1
    day = min(value.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def _period_sequence(start_date: date, horizon: int, freq: str) -> list[date]:
    if horizon <= 0:
        return []
    periods: list[date] = []
    current = start_date
    for _ in range(horizon):
        periods.append(current)
        if freq == "day":
            current = current + timedelta(days=1)
        elif freq == "week":
            current = current + timedelta(weeks=1)
        else:
            current = _add_months(current, 1)
    return periods


def _label_for_period(period: date, freq: str) -> str:
    if freq == "day":
        return period.isoformat()
    if freq == "week":
        iso = period.isocalendar()
        return f"{iso.year}-W{iso.week:02d}"
    return period.strftime("%Y-%m")


def _calendar_key(value: date, freq: str):
    """Groups a date by its position within a year, so a future period's default can be drawn
    from the same calendar position in history (e.g. "this future row is March" defaults from
    historical Marches) instead of a single flat all-time mean."""
    if freq == "day":
        return (value.month, value.day)
    if freq == "week":
        return value.isocalendar().week
    return value.month


def _calendar_bucketed_means(
    work: pd.DataFrame,
    hist_dates: "pd.Series | None",
    columns: list[str],
    freq: str,
    seasonal_names: "set[str] | None" = None,
) -> dict[str, dict]:
    """Per-column historical mean bucketed by `_calendar_key`, computed only for variables
    flagged seasonal (D3/T6: `Group.is_seasonal`/`Subgroup.is_seasonal`, resolved by
    `resolve_seasonal_flags` at the call site). `seasonal_names=None` buckets every column
    (used nowhere anymore, kept as the conservative default for this helper). Every caller
    already falls back to the flat mean when a bucket is missing (a name simply absent from the
    returned dict) — short history, a horizon that outruns a year of data, or here, a
    non-seasonal variable."""
    if hist_dates is None:
        return {}
    valid = hist_dates.notna()
    if not valid.any():
        return {}
    keys = hist_dates[valid].apply(lambda d: _calendar_key(d.date() if hasattr(d, "date") else d, freq))
    buckets: dict[str, dict] = {}
    target_columns = [c for c in columns if seasonal_names is None or c in seasonal_names]
    for name in target_columns:
        series = pd.to_numeric(work[name], errors="coerce").fillna(0.0)
        grouped = series[valid].groupby(keys).mean()
        buckets[name] = {k: float(v) for k, v in grouped.items()}
    return buckets


def _dump_definition(horizon: int, start_date: date, freq: str, adjustments: dict[str, dict[str, PeriodValue]]) -> str:
    payload = {
        "horizon": horizon,
        "start_date": start_date.isoformat(),
        "freq": freq,
        "adjustments": {
            period: {var: (value.model_dump() if isinstance(value, PeriodValue) else value) for var, value in vars_.items()}
            for period, vars_ in adjustments.items()
        },
    }
    return json.dumps(payload)


def _load_adjustments(data: dict | None) -> dict[str, dict[str, PeriodValue]]:
    if not isinstance(data, dict):
        return {}
    output: dict[str, dict[str, PeriodValue]] = {}
    for period, mapping in data.items():
        if not isinstance(mapping, dict):
            continue
        period_map: dict[str, PeriodValue] = {}
        for var, payload in mapping.items():
            if isinstance(payload, dict):
                try:
                    period_map[var] = PeriodValue(**payload)
                    continue
                except Exception:
                    pass
            try:
                period_map[var] = PeriodValue(mode="multiplier", value=float(payload))
            except Exception:
                continue
        if period_map:
            output[period] = period_map
    return output


def _load_definition(record: Scenario) -> ScenarioCreate:
    raw = None
    if record.adjustments_json:
        try:
            raw = json.loads(record.adjustments_json)
        except json.JSONDecodeError:
            raw = None
    start_date = date.today()
    freq = "month"
    horizon = 1
    adjustments: dict[str, dict[str, PeriodValue]] = {}

    if isinstance(raw, dict) and "horizon" in raw:
        horizon = int(raw.get("horizon", 1) or 1)
        freq = raw.get("freq", "month") or "month"
        start_val = raw.get("start_date")
        if isinstance(start_val, str):
            try:
                start_date = date.fromisoformat(start_val)
            except ValueError:
                start_date = date.today()
        adjustments = _load_adjustments(raw.get("adjustments"))
    elif isinstance(raw, list):
        # legacy structure: list of {variable, multiplier}
        period_key = start_date.isoformat()
        legacy: dict[str, PeriodValue] = {}
        for entry in raw:
            variable = entry.get("variable")
            if not variable:
                continue
            try:
                mult = float(entry.get("multiplier", 1.0))
            except Exception:
                mult = 1.0
            legacy[variable] = PeriodValue(mode="multiplier", value=mult)
        if legacy:
            adjustments[period_key] = legacy

    return ScenarioCreate(
        model_id=record.model_id,
        name=record.name,
        horizon=horizon,
        start_date=start_date,
        freq=freq,
        adjustments=adjustments,
    )


# Bump whenever `_compute_plan`'s numbers change for the same inputs, so cached
# `Scenario.results_json` from before is recomputed on read (2 = B-022 coarse-frequency fix).
PLAN_ENGINE_VERSION = 2


def _load_summary(record: Scenario) -> ScenarioSummary | None:
    if not record.results_json:
        return None
    try:
        payload = json.loads(record.results_json)
    except json.JSONDecodeError:
        return None
    if not isinstance(payload, dict):
        return None
    if payload.get("engine_version") != PLAN_ENGINE_VERSION:
        return None
    try:
        raw_economics = payload.get("economics")
        economics = None
        if raw_economics:
            economics = ScenarioEconomics(
                channels=[ScenarioChannelEconomics(**row) for row in raw_economics.get("channels", [])],
                total_investment=float(raw_economics.get("total_investment", 0.0)),
                total_revenue=raw_economics.get("total_revenue"),
                roi_total=raw_economics.get("roi_total"),
                roas_total=raw_economics.get("roas_total"),
                economics_configured=bool(raw_economics.get("economics_configured", False)),
            )
        return ScenarioSummary(
            periods=payload.get("periods", []),
            total=float(payload.get("total", 0.0)),
            average_per_period=float(payload.get("average_per_period", 0.0)),
            groups=[ContributionSlice(**row) for row in payload.get("groups", [])],
            subgroups=[ContributionSlice(**row) for row in payload.get("subgroups", [])],
            series=[ScenarioSeriesPoint(**row) for row in payload.get("series", [])],
            economics=economics,
            variable_baselines=payload.get("variable_baselines"),
            history=[ScenarioHistoryPoint(**row) for row in (payload.get("history") or [])],
            engine_version=payload.get("engine_version"),
        )
    except Exception:
        return None


def _serialize_group_totals(raw: defaultdict[str, float], g_map: dict) -> list[ContributionSlice]:
    slices: list[ContributionSlice] = []
    for key, val in raw.items():
        if abs(val) < 1e-9:
            continue
        if key == BASELINE_KEY:
            slices.append(ContributionSlice(id="baseline", name="Baseline", value=float(val)))
        elif key == OTHER_KEY or key is None:
            slices.append(ContributionSlice(id=None, name="Other", value=float(val)))
        else:
            g = g_map.get(key)
            name = g.name if g else "Other"
            slices.append(ContributionSlice(id=key, name=name, value=float(val)))
    slices.sort(key=lambda item: item.value, reverse=True)
    return slices


def _serialize_subgroup_totals(raw: defaultdict[str, float], sg_map: dict, g_map: dict) -> list[ContributionSlice]:
    slices: list[ContributionSlice] = []
    for key, val in raw.items():
        if abs(val) < 1e-9:
            continue
        if key == BASELINE_KEY:
            slices.append(ContributionSlice(id="baseline", name="Baseline", value=float(val)))
        elif key == OTHER_KEY or key is None:
            slices.append(ContributionSlice(id=None, name="Other", value=float(val)))
        else:
            sg = sg_map.get(key)
            name = sg.name if sg else "Other"
            slices.append(ContributionSlice(id=key, name=name, value=float(val)))
    slices.sort(key=lambda item: item.value, reverse=True)
    return slices


def _accumulate_contribution(
    group_totals: defaultdict[str, float],
    subgroup_totals: defaultdict[str, float],
    var_name: str,
    contribution: float,
    var_map: dict,
    sg_map: dict,
    g_map: dict,
):
    mapping = var_map.get(var_name, {})
    sg_id = mapping.get("subgroup_id")
    gid = mapping.get("group_id")
    if sg_id and sg_id in sg_map:
        subgroup_totals[sg_id] += contribution
        gid = gid or sg_map[sg_id].group_id
        if gid:
            group_totals[gid] += contribution
        else:
            group_totals[OTHER_KEY] += contribution
    elif gid and gid in g_map:
        group_totals[gid] += contribution
    else:
        subgroup_totals[OTHER_KEY] += contribution
        group_totals[OTHER_KEY] += contribution


# B-008: cap the projection horizon (~5 years at every frequency). Without it a huge daily
# horizon makes `_compute_plan` loop/allocate unboundedly on a single request.
MAX_HORIZON_BY_FREQ = {"day": 1830, "week": 260, "month": 60}
SCENARIO_NAME_MAX_LENGTH = 120


def _ensure_horizon(horizon: int, freq: str) -> None:
    limit = MAX_HORIZON_BY_FREQ.get(freq, MAX_HORIZON_BY_FREQ["month"])
    if horizon > limit:
        raise api_error(
            400, "SCENARIO_HORIZON_TOO_LONG", f"Horizon cannot exceed {limit} periods for freq={freq}", max=limit, freq=freq
        )


def _clean_scenario_name(name: str) -> str:
    cleaned = (name or "").strip()
    if not cleaned or len(cleaned) > SCENARIO_NAME_MAX_LENGTH:
        raise api_error(
            400,
            "SCENARIO_NAME_INVALID",
            f"Scenario name must be 1-{SCENARIO_NAME_MAX_LENGTH} characters",
            max=SCENARIO_NAME_MAX_LENGTH,
        )
    return cleaned


def _validate_adjustments(adjustments: dict[str, dict[str, PeriodValue]], media_names: set[str]) -> None:
    """B-008: rejects non-finite values anywhere, and negative values/multipliers on media
    variables (spend can't be negative: the Hill transform clips it to 0 while the scenario
    economics would still sum it, so ROI silently went wrong)."""
    for period, mapping in adjustments.items():
        for variable, adj in mapping.items():
            if not isinstance(adj, PeriodValue):
                continue
            if not np.isfinite(adj.value):
                raise api_error(
                    400, "INVALID_ADJUSTMENT_VALUE", "Adjustment values must be finite numbers", variable=variable, period=period
                )
            if variable in media_names and adj.value < 0:
                raise api_error(
                    400, "NEGATIVE_MEDIA_VALUE", "Media variables cannot be negative", variable=variable, period=period
                )


def _media_variable_names(session: Session, dataset_id: str, company_id: str, transform_params: dict) -> set[str]:
    names = set(transform_params.keys())
    names.update(ch.proxy_variable for ch in _load_channels(session, company_id, dataset_id) if ch.proxy_variable)
    return names


# B-007: how much observed history to send alongside a projection (context line in the chart).
HISTORY_MIN_PERIODS = 12
HISTORY_MAX_PERIODS = {"day": 90, "week": 52, "month": 24}


def _actual_history(
    actual: pd.Series, hist_dates: "pd.Series | None", freq: str, start_date: date, horizon: int
) -> list[ScenarioHistoryPoint]:
    """Observed dependent variable for the last N periods before `start_date`, bucketed into the
    scenario's frequency. When the scenario is coarser than the dataset (weekly data, monthly
    scenario) values are summed — same rule Predict's frequency conversion uses — and a trailing
    bucket with fewer observations than usual (a month only half observed) is dropped so it
    doesn't read as a fall."""
    if hist_dates is None:
        return []
    frame = pd.DataFrame({"date": hist_dates, "y": pd.to_numeric(actual, errors="coerce")}).dropna()
    frame = frame[frame["date"] < pd.Timestamp(start_date)]
    if frame.empty:
        return []
    frame["label"] = frame["date"].apply(lambda d: _label_for_period(d.date(), freq))
    grouped = frame.groupby("label", sort=False).agg(y=("y", "sum"), n=("y", "size"), first=("date", "min"))
    grouped = grouped.sort_values("first")
    if len(grouped) > 1:
        typical = int(grouped["n"].mode().iloc[0])
        if grouped["n"].iloc[-1] < typical:
            grouped = grouped.iloc[:-1]
    limit = HISTORY_MAX_PERIODS.get(freq, HISTORY_MAX_PERIODS["month"])
    count = min(max(horizon, HISTORY_MIN_PERIODS), limit)
    grouped = grouped.tail(count)
    return [ScenarioHistoryPoint(period=str(label), actual=float(row.y)) for label, row in grouped.iterrows()]


# B-022: dataset frequency (metadata, `Dataset.frequency`) mapped onto Predict's `freq` vocabulary.
DATASET_FREQ_TO_PLAN = {"daily": "day", "weekly": "week", "monthly": "month"}
FREQ_RANK = {"day": 0, "week": 1, "month": 2}


def _step_date(value: date, freq: str) -> date:
    if freq == "day":
        return value + timedelta(days=1)
    if freq == "week":
        return value + timedelta(weeks=1)
    return _add_months(value, 1)


def _simulation_grid(start_date: date, horizon: int, freq: str, dataset_frequency: str | None):
    """B-022: the model was fit on one row per dataset period, so it must be simulated at that
    grain. When the scenario is coarser (weekly data, monthly scenario) each scenario period is
    expanded into the dataset periods that start inside it; the caller simulates those and sums
    them back. Returns (scenario period dates, fine dates, parent index per fine date, fine freq)."""
    period_dates = _period_sequence(start_date, horizon, freq)
    fine_freq = DATASET_FREQ_TO_PLAN.get(dataset_frequency or "")
    if not fine_freq or FREQ_RANK[fine_freq] >= FREQ_RANK.get(freq, 2):
        return period_dates, period_dates, list(range(len(period_dates))), freq
    end = _step_date(period_dates[-1], freq) if period_dates else start_date
    fine_dates: list[date] = []
    parents: list[int] = []
    current = start_date
    parent = 0
    while current < end:
        while parent + 1 < len(period_dates) and current >= period_dates[parent + 1]:
            parent += 1
        fine_dates.append(current)
        parents.append(parent)
        current = _step_date(current, fine_freq)
    return period_dates, fine_dates, parents, fine_freq


def _observed_range(ds, work: pd.DataFrame, raw_df: pd.DataFrame) -> dict:
    """Last observed date of the model's data and the start of the period right after it (one
    step at the dataset's own frequency, a day if unknown) — Predict's default scenario start, so
    the projection picks up where the observed series ends instead of at "today"."""
    time_field = getattr(ds, "time_variable", None)
    if not time_field or time_field not in raw_df.columns:
        return {"last_observed_date": None, "next_period_start": None}
    dates = pd.to_datetime(raw_df.loc[work.index, time_field], errors="coerce").dropna()
    if dates.empty:
        return {"last_observed_date": None, "next_period_start": None}
    last = dates.max().date()
    step_freq = DATASET_FREQ_TO_PLAN.get(getattr(ds, "frequency", None) or "", "day")
    return {"last_observed_date": last.isoformat(), "next_period_start": _step_date(last, step_freq).isoformat()}


def _compute_plan(
    session: Session,
    model_id: str,
    company_id: str,
    *,
    horizon: int,
    start_date: date,
    freq: str,
    adjustments: dict[str, dict[str, PeriodValue]],
):
    _ensure_horizon(horizon, freq)
    m, ds, work, X, Xc, y, params, raw_df = _fit_from_model(session, model_id, company_id)
    var_map, sg_map, g_map = _group_maps(session, ds.id, company_id)
    transform_params = load_transform_params(session, m.id, company_id)
    media_names = _media_variable_names(session, ds.id, company_id, transform_params)
    _validate_adjustments(adjustments, media_names)

    coef_map: dict[str, float] = {name: float(params.get(name, 0.0)) for name in X.columns}
    # Raw (untransformed) historical mean: what defaults and multipliers are defined against.
    raw_means = {name: float(pd.to_numeric(work[name], errors="coerce").fillna(0.0).mean()) for name in X.columns}

    time_field = getattr(ds, "time_variable", None)
    hist_dates = (
        pd.to_datetime(raw_df.loc[work.index, time_field], errors="coerce")
        if time_field and time_field in raw_df.columns
        else None
    )
    seasonal_flags = resolve_seasonal_flags(session, ds.id, company_id, list(X.columns))
    seasonal_names = {name for name, flag in seasonal_flags.items() if flag}

    intercept = float(params.get("const", 0.0))
    period_dates, fine_dates, parents, fine_freq = _simulation_grid(
        start_date, horizon, freq, getattr(ds, "frequency", None)
    )
    labels = [_label_for_period(p, freq) for p in period_dates]
    sub_counts = [0] * len(labels)
    for parent in parents:
        sub_counts[parent] += 1
    # Calendar buckets at the grain actually simulated (ISO week for a weekly dataset even when the
    # scenario is monthly), so seasonal defaults keep their within-month shape.
    calendar_buckets = _calendar_bucketed_means(work, hist_dates, list(X.columns), fine_freq, seasonal_names)
    fine_keys = [_calendar_key(d, fine_freq) for d in fine_dates]

    # Per-variable RAW value for every simulated (fine) period. Media/spend variables are additive:
    # a scenario-period "value" is that period's total, spread evenly over its fine periods (the
    # grid's frequency conversion sums them the same way). Everything else is a level (a dummy, a
    # price, a temperature) applied as-is to each fine period. Multipliers scale each fine period's
    # own baseline, which is the same thing for both kinds.
    fine_baselines: dict[str, list[float]] = {}
    fine_raw: dict[str, np.ndarray] = {}
    for name in X.columns:
        bucketed = calendar_buckets.get(name, {})
        baselines = [float(bucketed.get(key, raw_means[name])) for key in fine_keys]
        fine_baselines[name] = baselines
        additive = name in media_names
        values = []
        for j, baseline in enumerate(baselines):
            parent = parents[j]
            adj = adjustments.get(labels[parent], {}).get(name)
            if isinstance(adj, PeriodValue):
                if adj.mode == "multiplier":
                    value = baseline * adj.value
                else:
                    value = adj.value / sub_counts[parent] if additive else adj.value
            else:
                value = baseline
            values.append(value)
        fine_raw[name] = np.asarray(values, dtype=float)

    # Media variables: run the adstock+Hill transform ONCE over history+future concatenated, so
    # carryover across the history/future boundary is correct.
    fine_model_input: dict[str, np.ndarray] = {}
    for name in X.columns:
        tparams = transform_params.get(name)
        if tparams is None:
            fine_model_input[name] = fine_raw[name]
            continue
        raw_history = pd.to_numeric(work[name], errors="coerce").fillna(0.0).to_numpy(dtype=float)
        combined = np.concatenate([raw_history, fine_raw[name]])
        transformed = apply_media_transform(combined, tparams.decay, tparams.hill_k, tparams.hill_s, tparams.lag)
        fine_model_input[name] = transformed[-len(fine_dates):] if fine_dates else np.array([])

    aggregate_groups: defaultdict[str, float] = defaultdict(float)
    aggregate_subgroups: defaultdict[str, float] = defaultdict(float)
    period_groups = [defaultdict(float) for _ in labels]
    period_subgroups = [defaultdict(float) for _ in labels]
    period_totals = [0.0] * len(labels)
    # Fine-grain raw and contribution series, only ever summed downstream (scenario economics).
    variable_raw_series: defaultdict[str, list[float]] = defaultdict(list)
    variable_contribution_series: defaultdict[str, list[float]] = defaultdict(list)

    for j in range(len(fine_dates)):
        parent = parents[j]
        group_totals = period_groups[parent]
        subgroup_totals = period_subgroups[parent]
        total = 0.0
        for name in X.columns:
            contribution = coef_map[name] * float(fine_model_input[name][j])
            total += contribution
            variable_raw_series[name].append(float(fine_raw[name][j]))
            variable_contribution_series[name].append(contribution)
            _accumulate_contribution(group_totals, subgroup_totals, name, contribution, var_map, sg_map, g_map)
        total += intercept
        group_totals[BASELINE_KEY] += intercept
        subgroup_totals[BASELINE_KEY] += intercept
        period_totals[parent] += total

    series_points: list[ScenarioTimeseriesSlice] = []
    for i, label in enumerate(labels):
        for key, val in period_groups[i].items():
            aggregate_groups[key] += val
        for key, val in period_subgroups[i].items():
            aggregate_subgroups[key] += val
        series_points.append(
            ScenarioTimeseriesSlice(
                period=label,
                y_pred=float(period_totals[i]),
                by_group=_serialize_group_totals(period_groups[i], g_map),
                by_subgroup=_serialize_subgroup_totals(period_subgroups[i], sg_map, g_map),
            )
        )

    total_value = sum(point.y_pred for point in series_points)
    economics = _compute_scenario_economics(
        session, ds.id, company_id, work, X.columns, variable_raw_series, variable_contribution_series
    )
    # Fase 5/P2: per-variable, per-scenario-period RAW baseline (before any adjustment), so the grid
    # seeds multiplier-mode cells against the same figure simulated here. With a coarser scenario
    # (B-022) it's the sum of the fine baselines for additive variables and their mean otherwise —
    # the same units the grid edits in.
    variable_period_baselines: dict[str, dict[str, float]] = {}
    for name in X.columns:
        sums = [0.0] * len(labels)
        for j, baseline in enumerate(fine_baselines[name]):
            sums[parents[j]] += baseline
        additive = name in media_names
        variable_period_baselines[name] = {
            labels[i]: float(sums[i] if additive or not sub_counts[i] else sums[i] / sub_counts[i])
            for i in range(len(labels))
        }
    summary = ScenarioSummary(
        periods=labels,
        total=total_value,
        average_per_period=total_value / horizon if horizon else 0.0,
        groups=_serialize_group_totals(aggregate_groups, g_map),
        subgroups=_serialize_subgroup_totals(aggregate_subgroups, sg_map, g_map),
        series=[ScenarioSeriesPoint(period=point.period, y_pred=point.y_pred) for point in series_points],
        economics=economics,
        variable_baselines=variable_period_baselines,
        history=_actual_history(work[m.y_var], hist_dates, freq, start_date, horizon),
        engine_version=PLAN_ENGINE_VERSION,
    )
    return summary, series_points


def _compute_scenario_economics(
    session: Session,
    dataset_id: str,
    company_id: str,
    filtered_df: pd.DataFrame,
    x_vars,
    variable_raw_series: dict[str, list[float]],
    variable_contribution_series: dict[str, list[float]],
) -> ScenarioEconomics | None:
    """Per-channel ROI/ROAS for the projected scenario, reusing the same InvestmentChannel/
    ConversionSettings catalog as Analysis/Economics — see services/economics.py. Channels
    whose cost can't be tied to their proxy_variable in dollars (resolve_channel_dollar_rate
    returns None) are silently omitted here rather than shown with a misleading number; this is
    a lighter-weight KPI breakdown than the full Economics module, not a replacement for it."""
    channels = _load_channels(session, company_id, dataset_id)
    if not channels:
        return None
    conversion_settings = _load_conversion_settings(session, company_id, dataset_id)
    conversion_rate, avg_value, configured = resolve_conversion_scalars(conversion_settings, filtered_df)

    rows: list[ScenarioChannelEconomics] = []
    total_investment = 0.0
    total_revenue: float | None = 0.0 if configured else None
    x_var_set = set(x_vars)
    for channel in channels:
        proxy = channel.proxy_variable
        if not proxy or proxy not in x_var_set or proxy not in variable_raw_series:
            continue
        dollar_rate = resolve_channel_dollar_rate(channel, parse_channel_config(channel))
        if dollar_rate is None:
            continue
        investment = sum(variable_raw_series[proxy]) * dollar_rate
        contribution = sum(variable_contribution_series[proxy])
        revenue = contribution * conversion_rate * avg_value if configured else None
        roi = (revenue - investment) / investment if (revenue is not None and investment) else None
        roas = (revenue / investment) if (revenue is not None and investment) else None
        total_investment += investment
        if configured:
            total_revenue = (total_revenue or 0.0) + revenue
        rows.append(
            ScenarioChannelEconomics(
                channel_id=channel.id,
                name=channel.name,
                proxy_variable=proxy,
                investment=investment,
                contribution=contribution,
                revenue=revenue,
                roi=roi,
                roas=roas,
            )
        )

    if not rows:
        return None
    roi_total = (total_revenue - total_investment) / total_investment if (total_revenue is not None and total_investment) else None
    roas_total = (total_revenue / total_investment) if (total_revenue is not None and total_investment) else None
    return ScenarioEconomics(
        channels=rows,
        total_investment=total_investment,
        total_revenue=total_revenue,
        roi_total=roi_total,
        roas_total=roas_total,
        economics_configured=configured,
    )


def _scenario_matrix(
    session: Session,
    model_id: str,
    company_id: str,
    *,
    horizon: int,
    start_date: date,
    freq: str,
    adjustments: dict[str, dict[str, PeriodValue]],
):
    """Assumptions export: per variable and scenario period, the raw value and its multiplier.
    Uses the exact per-period baselines `_compute_plan` simulates against (seasonal buckets, and
    since B-022 summed/averaged when the scenario is coarser than the dataset), so the export
    always matches what the grid shows."""
    summary, _ = _compute_plan(
        session, model_id, company_id, horizon=horizon, start_date=start_date, freq=freq, adjustments=adjustments
    )
    _, _, work, X, _, _, _, _ = _fit_from_model(session, model_id, company_id)
    labels = summary.periods
    baselines = summary.variable_baselines or {}
    rows: list[dict] = []
    for name in X.columns:
        # Raw historical mean, not the transformed X — assumptions/multipliers are defined
        # against raw spend, never against the already-adstocked/saturated value.
        mean = float(pd.to_numeric(work[name], errors="coerce").fillna(0.0).mean())
        values: dict[str, float] = {}
        multipliers: dict[str, float] = {}
        for label in labels:
            baseline = baselines.get(name, {}).get(label, mean)
            adj = adjustments.get(label, {}).get(name)
            if isinstance(adj, PeriodValue):
                if adj.mode == "multiplier":
                    multiplier = float(adj.value)
                    value = baseline * multiplier
                else:
                    value = float(adj.value)
                    multiplier = (value / baseline) if baseline else 0.0
            else:
                multiplier = 1.0
                value = baseline
            values[label] = float(value)
            multipliers[label] = float(multiplier)
        rows.append({"variable": name, "mean": mean, "values": values, "multipliers": multipliers})
    return labels, rows


def _safe_filename_part(value: str | None, fallback: str = "scenario") -> str:
    if not value:
        slug = fallback
    else:
        slug = re.sub(r"[^A-Za-z0-9._-]+", "-", value.strip())
        slug = slug.strip("-_") or fallback
    return slug.lower()


def _dataframe_response(df: pd.DataFrame, sheet_name: str, filename: str) -> StreamingResponse:
    return excel_response({sheet_name: df}, filename)


def _scenario_out_from_record(record: Scenario, session: Session, company_id: str, summary: ScenarioSummary | None = None) -> ScenarioOut:
    definition = _load_definition(record)
    summary_data = summary or _load_summary(record)
    # Fase 6: a cached `results_json` with no `economics` block is ambiguous — it might mean the
    # dataset genuinely has no investment channels (nothing to compute), or it might mean the
    # scenario was last saved *before* channels/conversion settings were configured (or before a
    # channel's proxy_variable was set) and has been stale ever since, since nothing invalidates
    # Scenario.results_json when those change. Only pay for a fresh recompute in the second case —
    # cheap enough to check (a channel-count query) to avoid re-fitting every scenario on every
    # list/get call for datasets that truly have no economics layer.
    stale_economics = (
        summary_data is not None
        and summary_data.economics is None
        and bool(_load_channels(session, company_id, record.dataset_id))
    )
    if summary_data is None or stale_economics:
        summary_data, _ = _compute_plan(
            session,
            record.model_id,
            company_id,
            horizon=definition.horizon,
            start_date=definition.start_date,
            freq=definition.freq,
            adjustments=definition.adjustments,
        )
        record.results_json = json.dumps(summary_data.model_dump())
        session.add(record)
        session.commit()
    dataset_id = record.dataset_id
    base_total = None
    delta_pct = None
    try:
        base_summary, _ = _compute_plan(
            session,
            record.model_id,
            company_id,
            horizon=definition.horizon,
            start_date=definition.start_date,
            freq=definition.freq,
            adjustments={},
        )
        base_total = float(base_summary.total)
        if base_total > 0:
            delta_pct = ((summary_data.total - base_total) / base_total) * 100
        elif base_total == 0:
            delta_pct = 0.0 if summary_data.total == 0 else None
    except Exception:
        base_total = None
        delta_pct = None
    return ScenarioOut(
        id=record.id,
        model_id=record.model_id,
        dataset_id=dataset_id,
        name=record.name,
        horizon=definition.horizon,
        start_date=definition.start_date,
        freq=definition.freq,
        adjustments=definition.adjustments,
        summary=summary_data,
        last_edited_at=record.last_edited_at or record.created_at,
        base_total=base_total,
        delta_pct_vs_base=delta_pct,
        is_featured=record.is_featured,
    )


def _require_model(session: Session, model_id: str, company_id: str) -> Model:
    return get_scoped(session, Model, model_id, company_id)


def _ensure_scenario_capacity(session: Session, model_id: str, company_id: str, limit: int = 5):
    existing = session.exec(
        select(Scenario.id).where(Scenario.model_id == model_id, Scenario.company_id == company_id)
    ).all()
    if len(existing) >= limit:
        raise api_error(400, "SCENARIO_LIMIT_REACHED", f"Maximum {limit} scenarios per model", limit=limit)


def _ensure_featured_capacity(session: Session, model_id: str, company_id: str, exclude_id: str, limit: int = 3):
    """P6: at most `limit` featured scenarios per model. `exclude_id` lets re-saving an
    already-featured scenario pass without counting itself twice."""
    existing = session.exec(
        select(Scenario.id).where(
            Scenario.model_id == model_id,
            Scenario.company_id == company_id,
            Scenario.is_featured == True,  # noqa: E712 — SQLAlchemy column comparison, not a Python bool check
            Scenario.id != exclude_id,
        )
    ).all()
    if len(existing) >= limit:
        raise api_error(400, "FEATURED_LIMIT_REACHED", f"Maximum {limit} featured scenarios per model", limit=limit)


def _generate_unique_scenario_name(session: Session, model_id: str, company_id: str, base_name: str) -> str:
    existing = {
        s.name
        for s in session.exec(
            select(Scenario).where(Scenario.model_id == model_id, Scenario.company_id == company_id)
        ).all()
    }
    if base_name not in existing:
        return base_name
    suffix = 2
    while f"{base_name} ({suffix})" in existing:
        suffix += 1
    return f"{base_name} ({suffix})"


@router.post("/{model_id}/simulate")
def simulate(
    model_id: str,
    body: SimulationRequest,
    membership: CurrentMembership = Depends(get_current_membership),
    session: Session = Depends(get_session),
):
    adjustments = {adj.variable: adj.multiplier for adj in body.adjustments}
    result = _compute_contributions(session, model_id, membership.company_id, adjustments)
    return result


@router.post("/scenarios/preview", response_model=ScenarioSummary)
def preview_scenario(
    body: ScenarioPreviewRequest,
    membership: CurrentMembership = Depends(get_current_membership),
    session: Session = Depends(get_session),
):
    _require_model(session, body.model_id, membership.company_id)
    summary, _ = _compute_plan(
        session,
        body.model_id,
        membership.company_id,
        horizon=body.horizon,
        start_date=body.start_date,
        freq=body.freq,
        adjustments=body.adjustments,
    )
    return summary


@router.post("/scenarios/assumptions/export")
def export_scenario_assumptions(
    body: ScenarioAssumptionsExportRequest = Body(...),
    membership: CurrentMembership = Depends(get_current_membership),
    session: Session = Depends(get_session),
):
    _require_model(session, body.model_id, membership.company_id)
    labels, rows = _scenario_matrix(
        session,
        body.model_id,
        membership.company_id,
        horizon=body.horizon,
        start_date=body.start_date,
        freq=body.freq,
        adjustments=body.adjustments,
    )
    export_rows: list[dict[str, float | str]] = []
    mode_key = "multipliers" if body.mode == "multipliers" else "values"
    for row in rows:
        record: dict[str, float | str] = {
            "Variable": row["variable"],
            "Mean": row["mean"],
        }
        source = row[mode_key]
        for label in labels:
            record[label] = source.get(label, 0.0)
        export_rows.append(record)

    columns = ["Variable", "Mean", *labels]
    df = pd.DataFrame(export_rows, columns=columns)
    filename = f"{_safe_filename_part(body.scenario_name)}-assumptions-{utcnow().strftime('%Y%m%d-%H%M%S')}.xlsx"
    return _dataframe_response(df, "Assumptions", filename)


@router.post("/scenarios/projected/export")
def export_projected_totals(
    body: ScenarioProjectedExportRequest = Body(...),
    membership: CurrentMembership = Depends(get_current_membership),
    session: Session = Depends(get_session),
):
    _require_model(session, body.model_id, membership.company_id)
    summary, _ = _compute_plan(
        session,
        body.model_id,
        membership.company_id,
        horizon=body.horizon,
        start_date=body.start_date,
        freq=body.freq,
        adjustments=body.adjustments,
    )
    hero_map: dict[str, float] = {}
    if body.include_hero:
        hero_summary, _ = _compute_plan(
            session,
            body.model_id,
            membership.company_id,
            horizon=body.horizon,
            start_date=body.start_date,
            freq=body.freq,
            adjustments={},
        )
        hero_map = {point.period: point.y_pred for point in hero_summary.series}
    scenario_map = {point.period: point.y_pred for point in summary.series}
    rows: list[dict[str, float | str | None]] = []
    for label in summary.periods:
        hero_value = hero_map.get(label)
        scenario_value = scenario_map.get(label)
        delta = scenario_value - hero_value if (hero_value is not None and scenario_value is not None) else None
        pct = (delta / hero_value * 100) if (hero_value not in (None, 0) and delta is not None) else None
        rows.append(
            {
                "Period": label,
                "Base Scenario": hero_value,
                "Scenario": scenario_value,
                "Delta": delta,
                "% Delta": pct,
            }
        )
    df = pd.DataFrame(rows, columns=["Period", "Base Scenario", "Scenario", "Delta", "% Delta"])
    filename = f"{_safe_filename_part(body.scenario_name)}-projected-{utcnow().strftime('%Y%m%d-%H%M%S')}.xlsx"
    return _dataframe_response(df, "Projected totals", filename)


@router.post("/scenarios", response_model=ScenarioOut)
def create_scenario(
    body: ScenarioCreate,
    membership: CurrentMembership = Depends(require_write_access),
    session: Session = Depends(get_session),
):
    model = _require_model(session, body.model_id, membership.company_id)
    name = _clean_scenario_name(body.name)
    _ensure_scenario_capacity(session, body.model_id, membership.company_id)
    summary, _ = _compute_plan(
        session,
        body.model_id,
        membership.company_id,
        horizon=body.horizon,
        start_date=body.start_date,
        freq=body.freq,
        adjustments=body.adjustments,
    )
    record = Scenario(
        id=str(uuid.uuid4()),
        company_id=membership.company_id,
        model_id=body.model_id,
        dataset_id=model.dataset_id,
        name=name,
        adjustments_json=_dump_definition(body.horizon, body.start_date, body.freq, body.adjustments),
        results_json=json.dumps(summary.model_dump()),
        last_edited_at=utcnow(),
    )
    session.add(record)
    session.commit()
    session.refresh(record)
    return _scenario_out_from_record(record, session, membership.company_id, summary)


@router.get("/scenarios", response_model=list[ScenarioOut])
def list_scenarios(
    model_id: str = Query(...),
    membership: CurrentMembership = Depends(get_current_membership),
    session: Session = Depends(get_session),
):
    _require_model(session, model_id, membership.company_id)
    records = session.exec(
        select(Scenario)
        .where(Scenario.model_id == model_id, Scenario.company_id == membership.company_id)
        .order_by(Scenario.last_edited_at.desc())
    ).all()
    return [_scenario_out_from_record(record, session, membership.company_id) for record in records]


@router.get("/scenarios/{scenario_id}", response_model=ScenarioOut)
def get_scenario(
    scenario_id: str,
    membership: CurrentMembership = Depends(get_current_membership),
    session: Session = Depends(get_session),
):
    record = get_scoped(session, Scenario, scenario_id, membership.company_id)
    return _scenario_out_from_record(record, session, membership.company_id)


@router.patch("/scenarios/{scenario_id}", response_model=ScenarioOut)
def update_scenario(
    scenario_id: str,
    body: ScenarioUpdate,
    membership: CurrentMembership = Depends(require_write_access),
    session: Session = Depends(get_session),
):
    record = get_scoped(session, Scenario, scenario_id, membership.company_id)
    definition = _load_definition(record)
    name = _clean_scenario_name(body.name) if body.name is not None else record.name
    horizon = body.horizon or definition.horizon
    start_date = body.start_date or definition.start_date
    freq = body.freq or definition.freq
    adjustments = body.adjustments or definition.adjustments

    if body.is_featured is True and not record.is_featured:
        _ensure_featured_capacity(session, record.model_id, membership.company_id, exclude_id=record.id)
    if body.is_featured is not None:
        record.is_featured = body.is_featured

    summary, _ = _compute_plan(
        session,
        record.model_id,
        membership.company_id,
        horizon=horizon,
        start_date=start_date,
        freq=freq,
        adjustments=adjustments,
    )
    record.name = name
    record.adjustments_json = _dump_definition(horizon, start_date, freq, adjustments)
    record.results_json = json.dumps(summary.model_dump())
    record.last_edited_at = utcnow()
    session.add(record)
    session.commit()
    session.refresh(record)
    return _scenario_out_from_record(record, session, membership.company_id, summary)


@router.post("/scenarios/{scenario_id}/duplicate", response_model=ScenarioOut)
def duplicate_scenario(
    scenario_id: str,
    membership: CurrentMembership = Depends(require_write_access),
    session: Session = Depends(get_session),
):
    original = get_scoped(session, Scenario, scenario_id, membership.company_id)
    _ensure_scenario_capacity(session, original.model_id, membership.company_id)
    new_name = _generate_unique_scenario_name(
        session, original.model_id, membership.company_id, f"{original.name} - copy"
    )
    record = Scenario(
        id=str(uuid.uuid4()),
        company_id=membership.company_id,
        model_id=original.model_id,
        dataset_id=original.dataset_id,
        name=new_name,
        adjustments_json=original.adjustments_json,
        results_json=original.results_json,
        is_featured=False,  # never inherit "featured" — that's a deliberate per-scenario pin, not a copyable attribute
        last_edited_at=utcnow(),
    )
    session.add(record)
    session.commit()
    session.refresh(record)
    return _scenario_out_from_record(record, session, membership.company_id)


@router.delete("/scenarios/{scenario_id}")
def delete_scenario(
    scenario_id: str,
    membership: CurrentMembership = Depends(require_write_access),
    session: Session = Depends(get_session),
):
    record = get_scoped(session, Scenario, scenario_id, membership.company_id)
    session.delete(record)
    session.commit()
    return {"status": "ok"}


@router.get("/scenarios/{scenario_id}/timeseries", response_model=ScenarioTimeseriesResponse)
def scenario_timeseries(
    scenario_id: str,
    membership: CurrentMembership = Depends(get_current_membership),
    session: Session = Depends(get_session),
):
    record = get_scoped(session, Scenario, scenario_id, membership.company_id)
    definition = _load_definition(record)
    summary, series = _compute_plan(
        session,
        record.model_id,
        membership.company_id,
        horizon=definition.horizon,
        start_date=definition.start_date,
        freq=definition.freq,
        adjustments=definition.adjustments,
    )
    record.results_json = json.dumps(summary.model_dump())
    session.add(record)
    session.commit()
    return ScenarioTimeseriesResponse(
        scenario_id=scenario_id,
        model_id=record.model_id,
        periods=summary.periods,
        series=series,
    )


@router.post("/scenarios/{scenario_id}/import", response_model=ScenarioOut)
async def import_scenario_plan(
    scenario_id: str,
    file: UploadFile = File(...),
    membership: CurrentMembership = Depends(require_write_access),
    session: Session = Depends(get_session),
):
    record = get_scoped(session, Scenario, scenario_id, membership.company_id)
    content = await file.read()
    try:
        df = pd.read_csv(io.BytesIO(content))
    except Exception as exc:
        raise api_error(400, "CSV_PARSE_ERROR", f"Unable to parse CSV: {exc}") from exc
    df.columns = [str(col).strip().lower() for col in df.columns]
    required_cols = {"period", "variable", "mode", "value"}
    missing = required_cols - set(df.columns)
    if missing:
        raise api_error(400, "CSV_MISSING_COLUMNS", f"Missing columns: {', '.join(missing)}", missing=sorted(missing))

    definition = _load_definition(record)
    model = _require_model(session, record.model_id, membership.company_id)
    known_variables = set(json.loads(model.x_vars_json))
    known_periods = {
        _label_for_period(p, definition.freq)
        for p in _period_sequence(definition.start_date, definition.horizon, definition.freq)
    }
    adjustments = {period: dict(vars_) for period, vars_ in definition.adjustments.items()}
    # B-008: every row must be usable — before, bad rows were silently skipped (and an unknown
    # mode silently became "multiplier"), so a typo'd import "succeeded" with missing changes.
    invalid_rows: list[dict] = []
    for index, row in df.iterrows():
        line = int(index) + 2  # 1-based, after the header row — what a spreadsheet shows
        period = "" if pd.isna(row.get("period")) else str(row.get("period")).strip()
        variable = "" if pd.isna(row.get("variable")) else str(row.get("variable")).strip()
        raw_mode = row.get("mode")
        mode = "multiplier" if pd.isna(raw_mode) or str(raw_mode).strip() == "" else str(raw_mode).strip().lower()
        if not period or not variable:
            invalid_rows.append({"row": line, "reason": "missing_period_or_variable"})
            continue
        if variable not in known_variables:
            invalid_rows.append({"row": line, "reason": "unknown_variable", "value": variable})
            continue
        if period not in known_periods:
            invalid_rows.append({"row": line, "reason": "period_outside_scenario", "value": period})
            continue
        if mode not in {"multiplier", "value"}:
            invalid_rows.append({"row": line, "reason": "invalid_mode", "value": mode})
            continue
        try:
            value = float(row.get("value"))
        except (TypeError, ValueError):
            value = float("nan")
        if not np.isfinite(value):
            invalid_rows.append({"row": line, "reason": "invalid_value"})
            continue
        adjustments.setdefault(period, {})[variable] = PeriodValue(mode=mode, value=value)
    if invalid_rows:
        raise api_error(
            400,
            "CSV_INVALID_ROWS",
            f"{len(invalid_rows)} invalid row(s) in CSV",
            count=len(invalid_rows),
            rows=", ".join(str(item["row"]) for item in invalid_rows[:10]),
            details=invalid_rows[:50],
        )

    summary, _ = _compute_plan(
        session,
        record.model_id,
        membership.company_id,
        horizon=definition.horizon,
        start_date=definition.start_date,
        freq=definition.freq,
        adjustments=adjustments,
    )
    record.adjustments_json = _dump_definition(definition.horizon, definition.start_date, definition.freq, adjustments)
    record.results_json = json.dumps(summary.model_dump())
    session.add(record)
    session.commit()
    session.refresh(record)
    return _scenario_out_from_record(record, session, membership.company_id, summary)


@router.get("/scenarios/{scenario_id}/export")
def export_scenario_plan(
    scenario_id: str,
    format: str = Query("csv", regex="^(csv|xlsx)$"),
    membership: CurrentMembership = Depends(get_current_membership),
    session: Session = Depends(get_session),
):
    record = get_scoped(session, Scenario, scenario_id, membership.company_id)
    definition = _load_definition(record)
    rows: list[dict] = []
    for period, mapping in definition.adjustments.items():
        for variable, value in mapping.items():
            rows.append(
                {
                    "period": period,
                    "variable": variable,
                    "mode": value.mode if isinstance(value, PeriodValue) else "multiplier",
                    "value": value.value if isinstance(value, PeriodValue) else float(value),
                }
            )
    if not rows:
        rows.append({"period": definition.start_date.isoformat(), "variable": "", "mode": "multiplier", "value": 1.0})
    df = pd.DataFrame(rows)

    filename = f"scenario-{scenario_id}.{format}"
    if format == "xlsx":
        return excel_response({"Scenario": df}, filename)

    csv_buffer = io.StringIO()
    df.to_csv(csv_buffer, index=False)
    csv_buffer.seek(0)
    return StreamingResponse(
        io.BytesIO(csv_buffer.getvalue().encode("utf-8")),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )
