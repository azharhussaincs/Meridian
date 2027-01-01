import io
import json

import pytest

V = "/api/v1"
NEW = {"given_name": "Test", "family_name": "Example", "birth_date": "1960-05-04", "sex": "female",
       "admission_status": "inpatient", "primary_diagnosis": None, "assigned_clinician_id": None}  # fmt: skip


def test_health_and_headers(anonymous):
    r = anonymous.get("/health/live")
    assert r.status_code == 200
    ready = anonymous.get("/health/ready").json()
    assert ready["checks"] == {"database": True, "model": True, "redis": True}
    assert r.headers["x-content-type-options"] == "nosniff"


def test_errors_share_one_shape_and_hide_input(login):
    r = login("clinician").post(f"{V}/patients", json=NEW | {"birth_date": "secret-value"})
    e = r.json()["error"]
    assert r.status_code == 422 and e["request_id"]
    assert e["details"][0]["field"] == "birth_date" and "secret-value" not in r.text


def test_create_edit_and_audit_patient(login):
    c = login("clinician")
    p = c.post(f"{V}/patients", json=NEW).json()
    assert p["mrn"] and p["risk_category"] is None
    r = c.put(f"{V}/patients/{p['id']}", json=NEW | {"primary_diagnosis": "Cellulitis"})
    assert r.json()["primary_diagnosis"] == "Cellulitis"
    refused = c.post(f"{V}/assessments", json={"patient_id": p["id"]})
    assert refused.status_code == 422  # nothing recorded, so no score is invented
    actions = {e["action"] for e in login("admin").get(f"{V}/audit", params={"size": 50}).json()["items"]}
    assert {"patient.create", "patient.update"} <= actions


@pytest.mark.parametrize(
    "change", [{"birth_date": "2190-01-01"}, {"sex": "x"}, {"given_name": " "}, {"extra": 1}]
)
def test_patient_validation(login, change):
    assert login("clinician").post(f"{V}/patients", json=NEW | change).status_code == 422


def test_search_filter_sort_and_paging(login):
    c = login("admin")
    rows = c.get(f"{V}/patients", params={"sort": "risk", "order": "desc", "size": 100}).json()["items"]
    risks = [r["risk_probability"] for r in rows if r["risk_probability"] is not None]
    assert risks == sorted(risks, reverse=True)
    low = c.get(f"{V}/patients", params={"category": "low", "size": 100}).json()
    assert low["items"] and all(r["risk_category"] == "low" for r in low["items"])
    first = c.get(f"{V}/patients", params={"sort": "mrn", "order": "asc", "size": 5, "page": 1}).json()
    second = c.get(f"{V}/patients", params={"sort": "mrn", "order": "asc", "size": 5, "page": 2}).json()
    assert not {r["id"] for r in first["items"]} & {r["id"] for r in second["items"]}
    assert c.get(f"{V}/patients", params={"q": "%"}).json()["total"] == 0  # wildcards are literal
    assert c.get(f"{V}/patients", params={"q": "' OR 1=1 --"}).json()["total"] == 0


def test_assessment_flow_vitals_change_the_score_and_review(login):
    c = login("clinician")
    listing = c.get(f"{V}/patients", params={"status": "inpatient", "category": "low"}).json()["items"]
    pid = listing[0]["id"]
    before = c.post(f"{V}/assessments", json={"patient_id": pid}).json()
    again = c.post(f"{V}/assessments", json={"patient_id": pid}).json()
    assert before["probability"] == again["probability"]
    from datetime import UTC, datetime

    worse = {"observed_at": datetime.now(UTC).isoformat(), "heart_rate": 135, "respiratory_rate": 32, "systolic_bp": 84,
             "diastolic_bp": 50, "spo2": 87, "temperature": 39.4, "supplemental_oxygen": True, "altered_consciousness": True}  # fmt: skip
    assert c.post(f"{V}/patients/{pid}/vitals", json=worse).status_code == 201
    after = c.post(f"{V}/assessments", json={"patient_id": pid}).json()
    assert after["probability"] > before["probability"] and after["category"] == "high"
    assert after["news2"]["total"] >= 7 and after["review_priority"] == "urgent"
    assert after["interval_low"] <= after["probability"] <= after["interval_high"]
    assert {e["title"] for e in after["evidence"]} & {"Respiratory rate", "Oxygen saturation", "Heart rate"}
    units = {x["feature"]: x["unit"] for x in after["contributions"]}
    assert units["diabetes"] == "yes/no"

    c.post(f"{V}/assessments", json={"patient_id": pid})
    assert sum(a["patient_id"] == pid for a in c.get(f"{V}/alerts").json()) == 1  # repeats do not pile up

    url = f"{V}/assessments/{after['id']}"
    assert c.post(f"{url}/review", json={"decision": "disagreed"}).status_code == 422
    done = c.post(f"{url}/review", json={"decision": "disagreed", "note": "Artefact"}).json()
    assert done["review_status"] == "disagreed" and done["probability"] == after["probability"]
    pdf = c.get(f"{url}/report")
    assert pdf.headers["content-type"] == "application/pdf" and pdf.content.startswith(b"%PDF-")


def test_vitals_validation(login):
    c = login("clinician")
    pid = c.get(f"{V}/patients").json()["items"][0]["id"]
    body = {"observed_at": "2199-01-01T00:00:00Z", "heart_rate": 80, "respiratory_rate": 14, "systolic_bp": 120,
            "diastolic_bp": 80, "spo2": 97, "temperature": 37}  # fmt: skip
    assert c.post(f"{V}/patients/{pid}/vitals", json=body).status_code == 422
    body |= {"observed_at": "2026-01-01T00:00:00Z", "diastolic_bp": 130}
    assert c.post(f"{V}/patients/{pid}/vitals", json=body).status_code == 422


def upload(c, pid, name, data, **extra):
    return c.post(
        f"{V}/records/upload",
        data={"patient_id": pid, "kind": "clinical_note", **extra},
        files={"file": (name, data)},
    )


def test_upload_extract_review_and_promote(login):
    c = login("clinician")
    pid = c.get(f"{V}/patients", params={"sort": "mrn", "order": "asc"}).json()["items"][0]["id"]
    note = "Assessment:\nAsthma. No evidence of pulmonary embolism.\n\nInvestigations:\nPotassium 4.1 mmol/L.\n\nAllergies:\nLatex allergy.\n"
    r = upload(c, pid, "../../etc/note.txt", note.encode(), document_date="2026-11-02")
    assert r.status_code in (201, 202), r.text
    doc = c.get(f"{V}/records/{r.json()['id']}").json()
    assert doc["status"] == "ready" and "/" not in doc["filename"]
    for e in doc["entities"]:
        assert doc["text"][e["start_char"] : e["end_char"]] == e["text"]
    potassium = next(e for e in doc["entities"] if e["normalized"] == "potassium")
    url = f"{V}/records/{doc['id']}/entities/{potassium['id']}/review"
    assert "Added" in c.post(url, json={"accept": True}).json()["message"]
    assert c.post(url, json={"accept": True}).status_code == 409
    lab = [x for x in c.get(f"{V}/patients/{pid}").json()["labs"] if x["source_document_id"] == doc["id"]]
    assert [x["value"] for x in lab] == [4.1]
    embolism = next(e for e in doc["entities"] if "embolism" in e["text"].lower())
    assert embolism["negated"]
    c.post(f"{V}/records/{doc['id']}/entities/{embolism['id']}/review", json={"accept": True})
    names = [d["name"].lower() for d in c.get(f"{V}/patients/{pid}").json()["diagnoses"]]
    assert not any("embolism" in n for n in names)  # a ruled-out diagnosis never enters the record
    assert c.get(f"{V}/records/{doc['id']}/file").content == note.encode()


@pytest.mark.parametrize(
    ("name", "data", "status"),
    [
        ("a.exe", b"MZ", 415), ("a.pdf", b"not a pdf", 415), ("a.pdf", b"%PDF-1.4 broken", 422), ("a.txt", b"", 422),
        ("a.txt", b"bin\x00ary", 415), ("a.json", b"{bad", 422), ("a.txt", b"\xff\xfe\xfa", 415),
        ("a.txt", b"x" * (10 * 1024 * 1024 + 1), 413),
    ],
)  # fmt: skip
def test_bad_uploads_are_refused(login, name, data, status):
    c = login("clinician")
    pid = c.get(f"{V}/patients").json()["items"][0]["id"]
    assert upload(c, pid, name, data).status_code == status


def test_pdf_csv_and_json_text_is_extracted(login):
    from reportlab.pdfgen import canvas

    c = login("clinician")
    pid = c.get(f"{V}/patients").json()["items"][0]["id"]
    buffer = io.BytesIO()
    page = canvas.Canvas(buffer)
    page.drawString(72, 700, "Haemoglobin 101 g/L")
    page.save()
    files = {
        "r.pdf": buffer.getvalue(),
        "r.csv": b"test,result\nHaemoglobin,101 g/L\n",
        "r2.csv": b"Test,Value,Unit,Date\nHaemoglobin,101,g/L,2026-01-02\n",
        "r.json": json.dumps({"Haemoglobin": "101 g/L"}).encode(),
        "r2.json": json.dumps({"results": [{"test": "Haemoglobin", "value": 101, "unit": "g/L"}]}).encode(),
    }
    for name, data in files.items():
        r = upload(c, pid, name, data)
        doc = c.get(f"{V}/records/{r.json()['id']}").json()
        assert doc["status"] == "ready", (name, doc["error"])
        assert any(e["normalized"] == "haemoglobin" and e["value"] == 101 for e in doc["entities"]), name


def test_analytics_agree_with_records(login):
    c = login("admin")
    d = c.get(f"{V}/analytics/dashboard").json()["risk_distribution"]
    counted = {
        k: c.get(f"{V}/patients", params={"category": k}).json()["total"] for k in ("low", "moderate", "high")
    }
    assert counted == {k: d[k] for k in counted}
    assert c.get(f"{V}/analytics/population").json()["sex"]
    m = c.get(f"{V}/analytics/model-performance").json()
    assert 0.5 < m["metrics"]["roc_auc"] < 1


def test_dashboard_counts_completed_and_reviewed_assessments(login):
    c = login("admin")

    def counts():
        return c.get(f"{V}/analytics/dashboard").json()["assessments"]

    before = counts()
    pid = c.get(f"{V}/patients").json()["items"][0]["id"]
    a = c.post(f"{V}/assessments", json={"patient_id": pid}).json()["id"]
    assert counts() == {"completed": before["completed"] + 1, "reviewed": before["reviewed"]}
    c.post(f"{V}/assessments/{a}/review", json={"decision": "agreed"})
    assert counts()["reviewed"] == before["reviewed"] + 1


def test_schema_matches_migrations(db):
    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext

    from app.models import Base

    assert (
        compare_metadata(
            MigrationContext.configure(db.connection(), opts={"compare_type": True}), Base.metadata
        )
        == []
    )
