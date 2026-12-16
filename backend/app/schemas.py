from __future__ import annotations

from datetime import date, datetime
from typing import Dict, List, Optional, Literal
from pydantic import BaseModel, Field


class ColumnInfo(BaseModel):
    name: str
    dtype: str


class DatasetDependencyInfo(BaseModel):
    variables: int = 0
    models: int = 0
    scenarios: int = 0


class ModelDependencyInfo(BaseModel):
    scenarios: int = 0


DatasetFrequency = Literal["daily", "weekly", "monthly"]


class DatasetOut(BaseModel):
    id: str
    display_name: str
    file_name: str
    n_rows: int
    total_rows: int
    n_cols: int
    sample_size: int | None = None
    time_variable: Optional[str] = None
    time_format: Optional[str] = None
    time_timezone: Optional[str] = None
    frequency: Optional[DatasetFrequency] = None
    version: int = 1
    previous_version_id: Optional[str] = None
    dependent_variable: Optional[str] = None
    created_at: datetime
    last_used_at: datetime
    columns: List[ColumnInfo]
    dependencies: DatasetDependencyInfo


class DatasetMeta(BaseModel):
    id: str
    name: str
    rows: int
    columns: int
    time_column: Optional[str] = None
    created_at: datetime
    last_used_at: datetime
    date_min: Optional[date] = None
    date_max: Optional[date] = None
    has_valid_dates: bool = False
    version: int = 1


class UploadResult(BaseModel):
    datasets: list[DatasetOut]


class PreviewResponse(BaseModel):
    columns: List[str]
    rows: List[dict]


class ColumnRename(BaseModel):
    from_name: str
    to_name: str


class ColumnRenameRequest(BaseModel):
    renames: List[ColumnRename]


class DatasetRenameRequest(BaseModel):
    display_name: str


class DatasetSampleSizeRequest(BaseModel):
    sample_size: Optional[int] = None


class DependentVariableRequest(BaseModel):
    column: Optional[str] = None


class DatasetFrequencyRequest(BaseModel):
    frequency: Optional[DatasetFrequency] = None
    """Manual override (Fase 5/P1). `None` clears it back to "not set" — it is NOT re-inferred
    here; the only place that infers a value is `PATCH /datasets/{id}/time_variable` when its own
    `frequency` field is omitted."""


class DatasetUpdateResponse(BaseModel):
    id: str
    display_name: str
    old_version: int
    new_version: int
    replaced_columns: dict
    rows: int
    cols: int
    status: Literal["updated"] = "updated"


class DatasetVersionInfo(BaseModel):
    version: int
    created_at: datetime


class DatasetVersionsResponse(BaseModel):
    versions: List[DatasetVersionInfo]


class TimeCandidate(BaseModel):
    name: str
    dtype: str
    parseable: bool


class TimeSelection(BaseModel):
    name: Optional[str] = None
    time_format: Optional[str] = None
    time_timezone: Optional[str] = None
    frequency: Optional[DatasetFrequency] = None


class TimeCandidateResponse(BaseModel):
    candidates: List[TimeCandidate]
    current: Optional[TimeSelection] = None


class TimeVariableRequest(BaseModel):
    column: Optional[str] = None
    coerce: bool = False
    time_format: Optional[str] = None
    timezone: Optional[str] = None
    frequency: Optional[DatasetFrequency] = None
    """Explicit override; when omitted, the backend infers it from the modal delta between
    consecutive sorted timestamps of `column`."""


class VariableOut(BaseModel):
    id: str
    dataset_id: str
    name: str
    dtype: str
    is_derived: bool
    subgroup_id: Optional[str] = None
    subgroup_name: Optional[str] = None
    group_id: Optional[str] = None
    group_name: Optional[str] = None
    is_excluded: bool = False
    display_name: Optional[str] = None
    unit: Optional[str] = None
    created_at: Optional[datetime] = None


class VariableHistoryItem(BaseModel):
    id: str
    op: str
    params: dict
    created_at: datetime


TransformOp = Literal[
    "lag", "decay", "log", "add", "sub", "mul", "div", "hill", "adstock",
    "constant", "date_dummy", "trend", "fourier",
]


class TransformRequest(BaseModel):
    dataset_id: str
    op: TransformOp
    new_name: str
    column: Optional[str] = None      # for lag/decay/log/hill/adstock
    n: Optional[int] = None           # for lag
    alpha: Optional[float] = None     # for decay (0<alpha<=1)
    left: Optional[str] = None        # for arithmetic
    right: Optional[str] = None       # for arithmetic
    k: Optional[float] = None         # for hill
    s: Optional[float] = None         # for hill
    decay: Optional[float] = None     # for adstock (0<=decay<1)
    lag: Optional[int] = None         # for adstock (T1: lag before adstock, same as apply_media_transform)
    value: Optional[float] = None     # for constant
    start_date: Optional[str] = None  # for date_dummy
    end_date: Optional[str] = None    # for date_dummy
    period: Optional[float] = None    # for fourier
    harmonic: Optional[int] = None    # for fourier (default 1)
    trig: Optional[str] = None        # for fourier: "sin" | "cos" (default "sin")


class TransformPreviewRequest(BaseModel):
    dataset_id: str
    operation: TransformOp
    column: Optional[str] = None
    params: Dict[str, float | int | str | None] = Field(default_factory=dict)
    limit: int = Field(default=200, ge=1, le=1000)


class TransformPreviewPoint(BaseModel):
    before: Optional[float] = None
    after: Optional[float] = None


class TransformResponse(BaseModel):
    variable: VariableOut
    preview: List[TransformPreviewPoint] = []


class GroupOut(BaseModel):
    id: str
    name: str
    apply_media_transform: bool = False
    is_baseline: bool = False
    is_seasonal: bool = False
    subgroups: List["SubgroupOut"]


class SubgroupOut(BaseModel):
    id: str
    name: str
    group_id: str
    apply_media_transform: bool = False
    is_seasonal: bool = False


GroupOut.model_rebuild()


class CreateGroupRequest(BaseModel):
    name: str
    apply_media_transform: bool = False
    is_baseline: bool = False
    is_seasonal: bool = False


class CreateSubgroupRequest(BaseModel):
    group_id: str
    name: str
    apply_media_transform: bool = False
    is_seasonal: bool = False


class AssignVariableRequest(BaseModel):
    dataset_id: str
    variable_name: str
    subgroup_id: Optional[str] = None
    group_id: Optional[str] = None


class RenameGroupRequest(BaseModel):
    name: Optional[str] = None
    apply_media_transform: Optional[bool] = None
    is_baseline: Optional[bool] = None
    is_seasonal: Optional[bool] = None


class RenameSubgroupRequest(BaseModel):
    name: Optional[str] = None
    apply_media_transform: Optional[bool] = None
    is_seasonal: Optional[bool] = None


class CategorizeRequest(BaseModel):
    group_id: Optional[str] = None
    subgroup_id: Optional[str] = None
    is_excluded: Optional[bool] = None
    display_name: Optional[str] = None
    unit: Optional[str] = None


class BulkCategorizeRequest(BaseModel):
    variable_ids: list[str]
    group_id: Optional[str] = None
    subgroup_id: Optional[str] = None
    is_excluded: Optional[bool] = None
    display_name: Optional[str] = None
    unit: Optional[str] = None


# Modeling
class CorrelationItem(BaseModel):
    name: str
    corr_y: Optional[float]
    corr_res: Optional[float] = None
    dtype: str
    derived: bool = False
    group_name: Optional[str] = None
    subgroup_name: Optional[str] = None
    series: Optional[list[Optional[float]]] = None
    """B-005: the variable over time for a sparkline — same rows as the correlation (sample_size
    respected), in chronological order, bucket-averaged down to at most SPARKLINE_POINTS values."""


class CorrelationResponse(BaseModel):
    y: str
    items: list[CorrelationItem]


class MediaGridConfig(BaseModel):
    """Override of services/model_fit.py's default adstock/Hill grid search space (M1), scoped
    to one model. Any field left unset falls back to that field's module default."""

    decays: Optional[list[float]] = None
    shapes: Optional[list[float]] = None
    lags: Optional[list[int]] = None
    k_quantiles: Optional[list[float]] = None


class CreateModelRequest(BaseModel):
    dataset_id: str
    name: str
    y_var: str
    x_vars: list[str]
    apply_media_transforms: bool = True
    media_grid: Optional[MediaGridConfig] = None


class ModelMetricsOut(BaseModel):
    r2: float
    adj_r2: float
    vif: list[dict]
    durbin_watson: float
    mae: float
    rmse: float
    mape: float | None = None


class ModelOut(BaseModel):
    id: str
    name: str
    dataset_id: str
    y_var: str
    x_vars: list[str]
    is_hero: bool
    role: Literal["hero", "challenger1", "challenger2", "none"] = "none"
    apply_media_transforms: bool = True
    media_grid: MediaGridConfig
    media_grid_combinations: int
    metrics: ModelMetricsOut


class ModelWithRole(BaseModel):
    id: str
    name: str
    dataset_id: str
    role: Optional[Literal["hero", "challenger1", "challenger2"]] = None
    r2: float
    adj_r2: float
    mae: float
    rmse: float
    mape: Optional[float] = None


class UpdateModelRequest(BaseModel):
    name: Optional[str] = None
    x_vars: Optional[list[str]] = None
    apply_media_transforms: Optional[bool] = None
    media_grid: Optional[MediaGridConfig] = None
    """Setting this (even to an all-default MediaGridConfig) forces a fresh grid search on the
    next fit, same as changing x_vars/apply_media_transforms."""


class ModelRoleRequest(BaseModel):
    role: Literal["hero", "challenger1", "challenger2", "none"]


class CoefficientItem(BaseModel):
    name: str
    display_name: Optional[str] = None
    coef: float
    std_err: float
    t_value: float
    p_value: float
    vif: Optional[float] = None
    beta_std: Optional[float] = None
    is_media: bool = False
    decay: Optional[float] = None
    half_life: Optional[float] = None
    hill_k: Optional[float] = None
    hill_s: Optional[float] = None
    lag: Optional[int] = None
    raw_mean: Optional[float] = None
    best_score: Optional[float] = None
    runner_up_score: Optional[float] = None


class ModelSummaryResponse(BaseModel):
    model_id: str
    intercept: CoefficientItem
    coefficients: list[CoefficientItem]
    y_mean: Optional[float] = None


class PredictionsResponse(BaseModel):
    index: list[str]
    y_true: list[float]
    y_pred: list[float]
    residuals: list[float]


class SummaryTableExportRequest(BaseModel):
    dataset_id: str
    model_id: str
    include_intercept: bool = True
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    group_mode: Literal["group", "group_subgroup", "variable"] = "group"


class Adjustment(BaseModel):
    variable: str
    multiplier: float


class SimulationRequest(BaseModel):
    adjustments: list[Adjustment] = []


class PeriodValue(BaseModel):
    mode: Literal["multiplier", "value"] = "multiplier"
    value: float


ScenarioAdjustments = Dict[str, Dict[str, PeriodValue]]


class ScenarioBase(BaseModel):
    model_id: str
    name: str
    horizon: int = Field(gt=0, description="Number of periods to plan for")
    start_date: date
    freq: Literal["day", "week", "month"] = "month"
    adjustments: ScenarioAdjustments = Field(default_factory=dict)


class ScenarioCreate(ScenarioBase):
    pass


class ScenarioUpdate(BaseModel):
    name: Optional[str] = None
    horizon: Optional[int] = Field(default=None, gt=0)
    start_date: Optional[date] = None
    freq: Optional[Literal["day", "week", "month"]] = None
    adjustments: Optional[ScenarioAdjustments] = None
    is_featured: Optional[bool] = None


class ScenarioPreviewRequest(BaseModel):
    model_id: str
    horizon: int = Field(gt=0)
    start_date: date
    freq: Literal["day", "week", "month"] = "month"
    adjustments: ScenarioAdjustments = Field(default_factory=dict)


class ContributionSlice(BaseModel):
    id: Optional[str]
    name: Optional[str]
    value: float


class ScenarioSeriesPoint(BaseModel):
    period: str
    y_pred: float


class ScenarioChannelEconomics(BaseModel):
    channel_id: str
    name: str
    proxy_variable: str
    investment: float
    contribution: float
    revenue: Optional[float] = None
    roi: Optional[float] = None
    roas: Optional[float] = None


class ScenarioEconomics(BaseModel):
    channels: list[ScenarioChannelEconomics]
    total_investment: float
    total_revenue: Optional[float] = None
    roi_total: Optional[float] = None
    roas_total: Optional[float] = None
    economics_configured: bool


class ScenarioHistoryPoint(BaseModel):
    """B-007: observed dependent variable for a period before the projection starts."""

    period: str
    actual: float


class ScenarioSummary(BaseModel):
    periods: list[str]
    total: float
    average_per_period: float
    groups: list[ContributionSlice]
    subgroups: list[ContributionSlice]
    series: list[ScenarioSeriesPoint]
    economics: Optional[ScenarioEconomics] = None
    variable_baselines: Optional[Dict[str, Dict[str, float]]] = None
    """Fase 5/P2: {variable_name: {period_label: raw_unit_baseline}} — the same seasonal/flat
    mean `_compute_plan` actually simulates multiplier-mode adjustments against, so the grid can
    stop guessing with a flat all-time mean."""
    history: Optional[list[ScenarioHistoryPoint]] = None
    engine_version: Optional[int] = None
    """B-022: version of `_compute_plan` that produced a cached summary (`Scenario.results_json`);
    an older/missing one is recomputed on read instead of served."""
    """B-007: last observed periods of the dependent variable before `start_date`, in the
    scenario's frequency (summed when coarser than the dataset), for the chart's context line."""


class ScenarioOut(BaseModel):
    id: str
    model_id: str
    dataset_id: Optional[str] = None
    name: str
    horizon: int
    start_date: date
    freq: Literal["day", "week", "month"]
    adjustments: ScenarioAdjustments
    summary: ScenarioSummary
    last_edited_at: datetime
    base_total: Optional[float] = None
    delta_pct_vs_base: Optional[float] = None
    is_featured: bool = False


class ScenarioTimeseriesSlice(BaseModel):
    period: str
    y_pred: float
    by_group: list[ContributionSlice]
    by_subgroup: list[ContributionSlice]


class ScenarioTimeseriesResponse(BaseModel):
    scenario_id: str
    model_id: str
    periods: list[str]
    series: list[ScenarioTimeseriesSlice]


class ScenarioAssumptionsExportRequest(ScenarioPreviewRequest):
    mode: Literal["multipliers", "absolute"] = "multipliers"
    scenario_name: Optional[str] = None


class ScenarioProjectedExportRequest(ScenarioPreviewRequest):
    scenario_name: Optional[str] = None
    include_hero: bool = True


# Economic layer (investment channels + ROI/ROAS)
InvestmentSourceMode = Literal["dataset_column", "rate_metric", "manual"]


class ManualInvestmentEntry(BaseModel):
    amount: float
    start_date: date
    end_date: date


class InvestmentChannelConfig(BaseModel):
    cost_column: Optional[str] = None  # source_mode == dataset_column
    rate_value: Optional[float] = None  # source_mode == rate_metric
    metric_column: Optional[str] = None  # source_mode == rate_metric
    entries: Optional[list[ManualInvestmentEntry]] = None  # source_mode == manual


class CreateInvestmentChannelRequest(BaseModel):
    dataset_id: str
    name: str
    source_mode: InvestmentSourceMode
    config: InvestmentChannelConfig
    proxy_variable: Optional[str] = None


class UpdateInvestmentChannelRequest(BaseModel):
    name: Optional[str] = None
    source_mode: Optional[InvestmentSourceMode] = None
    config: Optional[InvestmentChannelConfig] = None
    proxy_variable: Optional[str] = None
    unset_proxy_variable: bool = False  # explicit clear, since proxy_variable=None is ambiguous with "unchanged"


class InvestmentChannelOut(BaseModel):
    id: str
    dataset_id: str
    name: str
    source_mode: InvestmentSourceMode
    config: InvestmentChannelConfig
    proxy_variable: Optional[str] = None
    created_at: datetime


class ChannelEconomics(BaseModel):
    id: str
    name: str
    source_mode: InvestmentSourceMode
    proxy_variable: Optional[str] = None
    is_modeled: bool
    proxy_in_current_model: bool
    misconfigured: bool = False
    investment: float
    revenue: Optional[float] = None
    contribution: Optional[float] = None
    roi: Optional[float] = None
    roas: Optional[float] = None
    share_of_investment: float
    share_of_contribution: Optional[float] = None
    dollar_rate: Optional[float] = None


class EconomicsTotals(BaseModel):
    investment: float
    revenue: float
    contribution: float
    roi: Optional[float] = None
    roas: Optional[float] = None
    modeled_investment: float
    non_modeled_investment: float


class EconomicsModelInfo(BaseModel):
    id: str
    name: str
    dataset_id: str
    y_var: str
    x_vars: list[str]


# Dataset-scoped conversion_rate/avg_value config (replaces the old per-Model fields of the
# same name) — same 3 source modes as InvestmentChannel, minus the dated-entries manual case
# (these represent a rate/ticket size, not a $ spend plan, so "manual" is just a fixed value).
ConversionSourceMode = Literal["manual", "dataset_column", "rate_metric"]


class ConversionMetricConfig(BaseModel):
    value: Optional[float] = None  # source_mode == manual
    column: Optional[str] = None  # source_mode == dataset_column
    rate_value: Optional[float] = None  # source_mode == rate_metric
    metric_column: Optional[str] = None  # source_mode == rate_metric


class ConversionMetricInput(BaseModel):
    source_mode: ConversionSourceMode
    config: ConversionMetricConfig


class UpdateConversionSettingsRequest(BaseModel):
    dataset_id: str
    conversion_rate: ConversionMetricInput
    avg_value: ConversionMetricInput


class ConversionSettingsOut(BaseModel):
    dataset_id: str
    conversion_rate: ConversionMetricInput
    avg_value: ConversionMetricInput


class EconomicsSummaryResponse(BaseModel):
    model: EconomicsModelInfo
    economics_configured: bool
    totals: EconomicsTotals
    channels: list[ChannelEconomics]


# Budget optimizer (Fase 6 — Planner mode / Resumen Ejecutivo, shared engine)
BudgetObjective = Literal["max_revenue", "max_roi", "min_spend"]


class BudgetOptimizationRequest(BaseModel):
    budget: float = Field(gt=0)
    """Fase 5/P5 (D2): meaning depends on `objective`. "max_revenue": spend sums to EXACTLY this
    (equality). "max_roi": ceiling — spend sums to AT MOST this. "min_spend": ignored for the
    optimization itself, used only as a per-channel fallback upper bound when a channel has no
    usable historical max."""
    objective: BudgetObjective = "max_revenue"
    marginal_roi_threshold: Optional[float] = Field(default=None, ge=0)
    """"max_roi" only: minimum marginal ROI (e.g. 0.2 = 20%) required to keep allocating the next
    dollar to a channel. Omitted/None defaults to 0 — stop once the next dollar stops paying for
    itself."""
    target_revenue: Optional[float] = Field(default=None, gt=0)
    """"min_spend" only: required — the revenue (or contribution, if economics isn't configured)
    floor to reach while spending as little as possible."""


class ChannelAllocation(BaseModel):
    channel_id: str
    name: str
    proxy_variable: str
    suggested_spend: float
    dollar_rate: float
    """Dollars per unit of `proxy_variable` (see resolve_channel_dollar_rate) — callers applying
    `suggested_spend` (dollars) to a scenario's raw model-variable value must divide by this first,
    since the model/scenario pipeline works in the variable's native units, not dollars."""
    projected_contribution: float
    projected_revenue: Optional[float] = None
    historical_max_spend: Optional[float] = None
    """Fase 5/A09-R6: max $ ever spent on this channel historically (raw unit max × dollar_rate).
    None when it couldn't be computed — treat as "no known ceiling", not zero."""
    out_of_historical_range: bool = False
    """True when `suggested_spend` exceeds `historical_max_spend` — the model is extrapolating the
    Hill curve beyond any spend level it was actually fit against."""
    low_marginal_return: bool = False
    """Fase 5/A09-R8: true when this channel got ~$0 while at least one other channel received a
    positive allocation — i.e. it lost out on marginal return, not merely "budget was zero"."""


class ExcludedChannel(BaseModel):
    channel_id: str
    name: str
    reason: Literal["not_modeled", "no_transform_params", "no_dollar_rate"]


class BudgetOptimizationOut(BaseModel):
    allocations: list[ChannelAllocation]
    excluded_channels: list[ExcludedChannel]
    total_budget: float
    total_projected_contribution: float
    total_projected_revenue: Optional[float] = None
    economics_configured: bool


class EconomicsChannelSeries(BaseModel):
    channel_id: str
    channel_name: str
    is_modeled: bool
    investment: list[float]
    revenue: list[Optional[float]]


class EconomicsStackedTotals(BaseModel):
    investment: list[float]
    revenue: list[float]


class EconomicsStackedResponse(BaseModel):
    index: list[str]
    totals: EconomicsStackedTotals
    series: list[EconomicsChannelSeries]


MembershipRole = Literal["modelador", "visualizador", "admin_compania"]


class CompanyOut(BaseModel):
    id: str
    name: str
    currency_code: str
    created_at: datetime


class CreateCompanyRequest(BaseModel):
    name: str
    admin_user_id: str
    currency_code: str = "MXN"


class UpdateCompanyRequest(BaseModel):
    name: str
    currency_code: str | None = None


class MembershipOut(BaseModel):
    user_id: str
    email: str | None = None
    company_id: str
    role: MembershipRole
    created_at: datetime


class AddMembershipRequest(BaseModel):
    user_id: str
    role: MembershipRole


class UpdateMembershipRequest(BaseModel):
    role: MembershipRole


class UserLookupOut(BaseModel):
    user_id: str
    email: str


class MyMembershipOut(BaseModel):
    company_id: str
    company_name: str
    currency_code: str
    role: MembershipRole


class MyMembershipsOut(BaseModel):
    is_platform_admin: bool
    memberships: list[MyMembershipOut]


# Rebuild models so FastAPI/Pydantic resolve forward references with future annotations
ScenarioPreviewRequest.model_rebuild()
ScenarioAssumptionsExportRequest.model_rebuild()
ScenarioProjectedExportRequest.model_rebuild()


class ModelCheckVariable(BaseModel):
    name: str
    display_name: str
    value: Optional[float] = None


class ModelCheck(BaseModel):
    """B-006 — one suspicious-result flag. `code` is stable (the frontend translates it);
    `value`/`threshold` and each variable's `value` carry the number the message cites."""

    code: str
    severity: str  # "high" | "medium"
    value: Optional[float] = None
    threshold: Optional[float] = None
    variables: list[ModelCheckVariable] = []


class ModelChecksResponse(BaseModel):
    model_id: str
    checks: list[ModelCheck]
