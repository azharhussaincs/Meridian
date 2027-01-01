"""National Early Warning Score 2 (Royal College of Physicians, 2017), SpO2 scale 1.

A deterministic reference shown beside the model. It is not an input to the model.
"""


def _band(value: float, bands: list[tuple[float, int]], above: int) -> int:
    return next((score for upper, score in bands if value <= upper), above)


def news2(v: dict[str, float | None]) -> dict | None:
    needed = ["respiratory_rate", "spo2", "systolic_bp", "heart_rate", "temperature"]
    if any(v.get(k) is None for k in needed):
        return None
    parts = {
        "respiratory_rate": _band(v["respiratory_rate"], [(8, 3), (11, 1), (20, 0), (24, 2)], 3),
        "spo2": _band(v["spo2"], [(91, 3), (93, 2), (95, 1)], 0),
        "supplemental_oxygen": 2 if v.get("supplemental_oxygen") else 0,
        "systolic_bp": _band(v["systolic_bp"], [(90, 3), (100, 2), (110, 1), (219, 0)], 3),
        "heart_rate": _band(v["heart_rate"], [(40, 3), (50, 1), (90, 0), (110, 1), (130, 2)], 3),
        "altered_consciousness": 3 if v.get("altered_consciousness") else 0,
        "temperature": _band(v["temperature"], [(35.0, 3), (36.0, 1), (38.0, 0), (39.0, 1)], 2),
    }
    total = sum(parts.values())
    if total >= 7:
        band = "high"
    elif total >= 5:
        band = "medium"
    else:
        band = "low-medium" if 3 in parts.values() else "low"
    return {"total": total, "band": band, "components": parts}
