"""Data behind the dashboard, registry, copilot, audit log and system pages."""

import uuid

import pytest

V = "/api/v1"


def test_dashboard_names_the_model_and_the_values_that_raised_each_estimate(login):
    d = login("admin").get(f"{V}/analytics/dashboard").json()
    assert d["model"]["version"] and d["generated_at"] and d["latest_assessment_at"]
    assert d["review_queue"]
    for row in d["review_queue"]:
        detail = login("admin").get(f"{V}/assessments/{row['assessment_id']}").json()
        raised = [c for c in detail["contributions"] if c["observed"] and c["contribution"] > 0]
        raised.sort(key=lambda c: -c["contribution"])
        assert [f["label"] for f in row["factors"]] == [c["label"] for c in raised[:3]]
        break
    for alert in d["alerts"]:
        assert alert["category"] == "high" and 0 < alert["probability"] <= 1 and alert["review_status"]


def test_registry_filters_by_diagnosis_within_the_callers_patients(login):
    c = login("clinician")
    names = c.get(f"{V}/patients/diagnoses").json()
    assert names == sorted(names) and names
    found = c.get(f"{V}/patients", params={"diagnosis": names[0], "size": 100}).json()
    assert found["total"] and {p["primary_diagnosis"] for p in found["items"]} == {names[0]}
    everyone = login("admin").get(f"{V}/patients", params={"diagnosis": names[0]}).json()
    assert everyone["total"] >= found["total"]


def test_population_groups_add_up(login):
    c = login("admin")
    p = c.get(f"{V}/analytics/population").json()
    for group in p["by_diagnosis"] + p["by_age"]:
        assert group["low"] + group["moderate"] + group["high"] == group["count"]
    total = c.get(f"{V}/analytics/dashboard").json()["assessments"]["completed"]
    assert sum(r["count"] for r in p["reviews"]) == total
    recent = c.get(f"{V}/analytics/population", params={"days": 1}).json()
    assert sum(r["count"] for r in recent["reviews"]) <= total


def test_question_history_belongs_to_the_person_who_asked(login, patient_id):
    pid = patient_id("SYN-1002")
    admin = login("admin")
    for q in ("Which medications is this patient taking?", "What information is missing?"):
        assert admin.post(f"{V}/ai/ask", json={"patient_id": pid, "question": q}).status_code == 200
    mine = admin.get(f"{V}/ai/history", params={"patient_id": pid}).json()
    assert [a["output"]["question"] for a in mine][-2:] == [
        "Which medications is this patient taking?", "What information is missing?",
    ]  # fmt: skip
    for name in ("clinician", "clinician2", "clinician3"):
        r = login(name).get(f"{V}/ai/history", params={"patient_id": pid})
        assert r.status_code == 404 or r.json() == []


def test_assessment_history_lists_run_and_review(login, patient_id):
    c = login("admin")
    a = c.post(f"{V}/assessments", json={"patient_id": patient_id("SYN-1007")}).json()
    c.post(f"{V}/assessments/{a['id']}/review", json={"decision": "agreed"})
    events = c.get(f"{V}/assessments/{a['id']}/history").json()
    assert [e["action"] for e in events] == ["assessment.review", "assessment.run"]
    assert events[0]["decision"] == "agreed" and events[0]["actor"]
    assert c.get(f"{V}/assessments/{uuid.uuid4()}/history").status_code == 404


def test_administrator_adds_a_user_who_can_sign_in(login, anonymous):
    c = login("admin")
    body = {"email": "New.Nurse@demo.example.com", "username": "new.nurse", "full_name": "New Nurse", "role": "nurse", "password": "a-long-passphrase"}  # fmt: skip
    made = c.post(f"{V}/users", json=body)
    assert made.status_code == 201 and "password" not in made.text
    assert c.post(f"{V}/users", json=body).status_code == 409
    assert (
        c.post(f"{V}/users", json=body | {"username": "x@y", "email": "o@demo.example.com"}).status_code
        == 422
    )
    assert c.post(f"{V}/users", json=body | {"username": "short", "email": "o@demo.example.com", "password": "admin"}).status_code == 422  # fmt: skip
    signed = anonymous.post(
        f"{V}/auth/login", json={"username": "new.nurse", "password": "a-long-passphrase"}
    )
    assert signed.status_code == 200 and signed.json()["user"]["role"] == "nurse"
    row = next(u for u in c.get(f"{V}/users").json() if u["username"] == "new.nurse")
    assert row["last_sign_in_at"]


def test_audit_log_filters(login):
    c = login("admin")
    options = c.get(f"{V}/audit/filters").json()
    assert "auth.login" in options["actions"]
    who = options["actors"][0]["id"]
    page = c.get(
        f"{V}/audit", params={"action": "auth.login", "user_id": who, "outcome": "success", "days": 1}
    ).json()
    assert {(e["action"], e["outcome"]) for e in page["items"]} <= {("auth.login", "success")}
    assert page["total"] < c.get(f"{V}/audit").json()["total"]


def test_system_status_reports_services_without_secrets(login):
    from app.core.config import get_settings

    r = login("admin").get(f"{V}/system/status")
    assert r.status_code == 200
    services = {s["name"]: s["ok"] for s in r.json()["services"]}
    assert services["Database"] and services["Cache and task queue"] and services["Risk model"]
    s = get_settings()
    for secret in (s.jwt_secret, s.demo_user_password, s.database_url):
        assert secret not in r.text


@pytest.mark.parametrize("path", ["/system/status", "/audit/filters"])
@pytest.mark.parametrize("name", ["clinician", "nurse", "analyst"])
def test_administration_data_is_for_administrators(login, name, path):
    assert login(name).get(f"{V}{path}").status_code == 403


def test_abnormal_and_change_questions_select_the_right_measurements(db):
    from sqlalchemy import select

    from app.ai import service
    from app.models import Patient
    from app.rag import facts

    checked = 0
    for patient in db.scalars(select(Patient).order_by(Patient.mrn).limit(6)):
        outside = {c for _, c in facts.notable(service.gather(db, patient).chart)}
        a = service.answer(db, patient, "Identify important abnormal laboratory results", generate=False)
        for e in a.supporting_evidence:
            if e.source_type == "lab":
                assert "above" in e.excerpt or "below" in e.excerpt
                checked += 1
        assert a.established or not outside or not a.statements
        change = service.answer(db, patient, "Identify changes in the patient's condition", generate=False)
        assert {e.source_type for e in change.supporting_evidence} <= {"lab", "vital"} and change.statements
    assert checked


def test_active_queue_and_filtered_export(login):
    import csv
    from datetime import datetime, timedelta

    c = login("admin")
    d = c.get(f"{V}/analytics/dashboard").json()
    assert len(d["review_queue"]) == d["needs_review"] <= d["active_assessed"] <= d["inpatients"]
    now = datetime.fromisoformat(d["generated_at"])
    for row in d["review_queue"]:
        assert row["open_encounter"] and row["review_status"] == "pending"
        assert now - timedelta(hours=48) < datetime.fromisoformat(row["index_time"]) <= now
        assert c.get(f"{V}/patients/{row['patient_id']}").json()["admission_status"] == "inpatient"
    filters = {"status": "inpatient", "days": 7}
    p = c.get(f"{V}/analytics/population", params=filters | {"assessed_only": True}).json()
    export = c.get(f"{V}/analytics/assessments.csv", params=filters)
    rows = list(csv.DictReader(export.text.splitlines()))
    assert rows and len(rows) == sum(r["count"] for r in p["reviews"])
    assert len({r["mrn"] for r in rows}) == sum(g["count"] for g in p["by_age"])
    assert {g["name"] for g in p["admission_status"]} == {"inpatient"}


def test_more_information_decision_round_trips(login, patient_id):
    c = login("admin")
    a = c.post(f"{V}/assessments", json={"patient_id": patient_id("SYN-1007")}).json()
    url = f"{V}/assessments/{a['id']}"
    note = "Additional information requested for the demonstration."
    result = c.post(url + "/review", json={"decision": "needs_information", "note": note})
    assert result.status_code == 200
    reopened = c.get(url).json()
    assert reopened["review_status"] == "needs_information" and reopened["review_note"] == note
    assert reopened["probability"] == a["probability"]
