"""B-006 — sanity checks on a fitted model: results that are possible but suspicious enough
that whoever reads the model's numbers should look twice before trusting them.

Pure functions over the already-fitted pieces (coefficients, p-values, fit metrics, media
transform params, contributions); the router (`routers/analysis.py::model_checks`) gathers
those and caches the result. Thresholds match the badges Modeling already shows (R² 0.70,
VIF 5, Durbin-Watson 1.5–2.5) so a flag here never contradicts a «Bueno» there.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

R2_MIN = 0.70
VIF_MAX = 5.0
DW_RANGE = (1.5, 2.5)
MEDIA_P_VALUE_MAX = 0.10
DOMINANT_SHARE = 0.80

# Order the checks are shown in: what invalidates a reading of the results first, model
# quality after, "worth a look" last.
SEVERITY_HIGH = "high"
SEVERITY_MEDIUM = "medium"


@dataclass
class CheckVariable:
    name: str
    display_name: str
    value: Optional[float] = None


@dataclass
class Check:
    code: str
    severity: str
    value: Optional[float] = None
    threshold: Optional[float] = None
    variables: list[CheckVariable] = field(default_factory=list)


@dataclass
class MediaChannel:
    name: str
    display_name: str
    coef: float
    p_value: Optional[float]
    contribution: Optional[float]
    decay: Optional[float] = None
    lag: Optional[int] = None


@dataclass
class GroupContribution:
    name: str
    contribution: float


def run_checks(
    *,
    r2: Optional[float],
    durbin_watson: Optional[float],
    vifs: list[CheckVariable],
    media: list[MediaChannel],
    actionable_groups: list[GroupContribution],
    max_decay: Optional[float],
    max_lag: Optional[int],
) -> list[Check]:
    checks: list[Check] = []

    negative_media = [c for c in media if c.coef < 0]
    if negative_media:
        checks.append(
            Check(
                code="NEGATIVE_MEDIA_COEFFICIENT",
                severity=SEVERITY_HIGH,
                variables=[CheckVariable(c.name, c.display_name, c.coef) for c in negative_media],
            )
        )

    negative_groups = [g for g in actionable_groups if g.contribution < 0]
    if negative_groups:
        checks.append(
            Check(
                code="NEGATIVE_GROUP_CONTRIBUTION",
                severity=SEVERITY_HIGH,
                variables=[CheckVariable(g.name, g.name, g.contribution) for g in negative_groups],
            )
        )

    if r2 is not None and r2 < R2_MIN:
        checks.append(Check(code="LOW_FIT", severity=SEVERITY_HIGH, value=r2, threshold=R2_MIN))

    not_significant = [
        c for c in media if c.coef >= 0 and c.p_value is not None and c.p_value > MEDIA_P_VALUE_MAX
    ]
    if not_significant:
        checks.append(
            Check(
                code="MEDIA_NOT_SIGNIFICANT",
                severity=SEVERITY_MEDIUM,
                threshold=MEDIA_P_VALUE_MAX,
                variables=[CheckVariable(c.name, c.display_name, c.p_value) for c in not_significant],
            )
        )

    collinear = sorted((v for v in vifs if v.value is not None and v.value > VIF_MAX), key=lambda v: -(v.value or 0))
    if collinear:
        checks.append(Check(code="HIGH_COLLINEARITY", severity=SEVERITY_MEDIUM, threshold=VIF_MAX, variables=collinear))

    if durbin_watson is not None and not (DW_RANGE[0] <= durbin_watson <= DW_RANGE[1]):
        checks.append(Check(code="AUTOCORRELATION", severity=SEVERITY_MEDIUM, value=durbin_watson))

    # The fitted carryover sits on the edge of the grid that was searched: the true value may
    # lie beyond it, so widening the grid (Modeling → media grid) is worth a try. A grid whose
    # max is 0 (carryover disabled on purpose) never flags.
    if max_decay is not None and max_decay > 0:
        at_edge = [c for c in media if c.decay is not None and c.decay >= max_decay - 1e-9]
        if at_edge:
            checks.append(
                Check(
                    code="DECAY_AT_GRID_EDGE",
                    severity=SEVERITY_MEDIUM,
                    threshold=max_decay,
                    variables=[CheckVariable(c.name, c.display_name, c.decay) for c in at_edge],
                )
            )
    if max_lag is not None and max_lag > 0:
        at_edge = [c for c in media if c.lag is not None and c.lag >= max_lag]
        if at_edge:
            checks.append(
                Check(
                    code="LAG_AT_GRID_EDGE",
                    severity=SEVERITY_MEDIUM,
                    threshold=float(max_lag),
                    variables=[CheckVariable(c.name, c.display_name, float(c.lag or 0)) for c in at_edge],
                )
            )

    # One channel carrying almost all of media's (positive) contribution: plausible, but often
    # a sign the other channels are being absorbed by it (collinearity, shared flighting).
    positive = [c for c in media if c.contribution is not None and c.contribution > 0]
    total_positive = sum(c.contribution or 0.0 for c in positive)
    if len(media) >= 2 and total_positive > 0:
        top = max(positive, key=lambda c: c.contribution or 0.0)
        share = (top.contribution or 0.0) / total_positive
        if share > DOMINANT_SHARE:
            checks.append(
                Check(
                    code="DOMINANT_CHANNEL",
                    severity=SEVERITY_MEDIUM,
                    value=share,
                    threshold=DOMINANT_SHARE,
                    variables=[CheckVariable(top.name, top.display_name, share)],
                )
            )

    return checks
