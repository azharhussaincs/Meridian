"""Who can reach what. Records outside a user's list must look exactly like records that do not exist."""

import uuid

import pytest

V = "/api/v1"


@pytest.fixture
def foreign(login):
    """A patient, document and assessment belonging to another clinician's list, plus a client who must not see them."""
    own = login("clinician")
    other = login("clinician2")
    pid = other.get(f"{V}/patients").json()["items"][0]["id"]
    assert own.get(f"{V}/patients").json()["total"] > 0
    doc = other.get(f"{V}/patients/{pid}/records").json()[0]["id"]
    assessment = other.get(f"{V}/patients/{pid}/assessments").json()[0]["id"]
    return own, other, pid, doc, assessment


def test_other_clinicians_records_are_not_found(foreign):
    own, other, pid, doc, a = foreign
    reads = [f"patients/{pid}", f"patients/{pid}/records", f"patients/{pid}/assessments", f"records/{doc}",
             f"records/{doc}/file", f"assessments/{a}", f"assessments/{a}/report"]  # fmt: skip
    for path in reads:
        r = own.get(f"{V}/{path}")
        assert r.status_code == 404, path
    missing = own.get(f"{V}/patients/{uuid.uuid4()}")
    hidden = own.get(f"{V}/patients/{pid}")
    assert missing.json()["error"]["message"] == hidden.json()["error"]["message"]
    posts = {
        "assessments": {"patient_id": pid}, "ai/ask": {"patient_id": pid, "question": "Which medications?"},
        "ai/summarize": {"patient_id": pid}, "ai/clinical-insights": {"patient_id": pid},
        "ai/extract": {"document_id": doc, "use_llm": False}, f"assessments/{a}/review": {"decision": "agreed"},
    }  # fmt: skip
    for path, body in posts.items():
        assert own.post(f"{V}/{path}", json=body).status_code == 404, path
    upload = own.post(
        f"{V}/records/upload", data={"patient_id": pid, "kind": "other"}, files={"file": ("a.txt", b"x y")}
    )
    assert upload.status_code == 404
    assert other.get(f"{V}/patients/{pid}").status_code == 200


def test_ai_results_and_alerts_are_scoped(foreign, login):
    own, other, pid, _, _ = foreign
    answer = other.post(f"{V}/ai/ask", json={"patient_id": pid, "question": "Which medications?"}).json()
    assert other.get(f"{V}/ai/summaries/{answer['id']}").status_code == 200
    assert own.get(f"{V}/ai/summaries/{answer['id']}").status_code == 404
    mine = {p["id"] for p in own.get(f"{V}/patients", params={"size": 100}).json()["items"]}
    assert all(a["patient_id"] in mine for a in own.get(f"{V}/alerts").json())
    for a in login("admin").get(f"{V}/alerts").json():
        if a["patient_id"] not in mine:
            assert own.post(f"{V}/alerts/{a['id']}/acknowledge").status_code == 404


def test_lists_search_and_dashboard_only_count_visible_patients(foreign, login):
    own, _, pid, _, _ = foreign
    other_mrn = login("admin").get(f"{V}/patients/{pid}").json()["mrn"]
    assert own.get(f"{V}/patients", params={"q": other_mrn}).json()["total"] == 0
    total = own.get(f"{V}/patients").json()["total"]
    assert own.get(f"{V}/analytics/dashboard").json()["total_patients"] == total
    assert login("admin").get(f"{V}/patients").json()["total"] > total
    assert other_mrn not in own.get(f"{V}/analytics/assessments.csv").text


ROLE_RULES = [
    ("GET", "/users", {"admin"}), ("GET", "/audit", {"admin"}),
    ("POST", "/models/train", {"admin"}), ("GET", "/models", {"admin", "clinician", "analyst"}),
    ("GET", "/patients", {"admin", "clinician", "nurse"}), ("GET", "/alerts", {"admin", "clinician", "nurse"}),
    ("GET", "/analytics/population", {"admin", "clinician", "analyst"}),
    ("GET", "/analytics/assessments.csv", {"admin", "clinician"}),
    ("POST", "/ai/ask", {"admin", "clinician", "nurse"}), ("POST", "/patients", {"admin", "clinician"}),
]  # fmt: skip


@pytest.mark.parametrize("role", ["admin", "clinician", "nurse", "analyst"])
def test_role_permissions(login, role):
    client = login(role)
    for method, path, allowed in ROLE_RULES:
        # The body is invalid on purpose. Permission is checked anyway, and nothing is created or trained.
        r = client.request(method, V + path, json={"n_patients": 1} if method == "POST" else None)
        assert (r.status_code != 403) == (role in allowed), (role, path, r.status_code)


def test_analyst_dashboard_has_no_patient_details(login):
    d = login("analyst").get(f"{V}/analytics/dashboard").json()
    assert d["total_patients"] > 0
    assert not d["recent_assessments"] and not d["review_queue"] and not d["alerts"] and not d["activity"]


def test_nurse_can_run_but_not_sign_off(login):
    c = login("nurse")
    pid = c.get(f"{V}/patients").json()["items"][0]["id"]
    a = c.post(f"{V}/assessments", json={"patient_id": pid})
    assert a.status_code == 201
    assert c.post(f"{V}/assessments/{a.json()['id']}/review", json={"decision": "agreed"}).status_code == 403


def test_admin_blocks_user_and_cannot_lock_self_out(login):
    admin, victim = login("admin"), login("analyst")
    users = {u["email"].split("@")[0]: u["id"] for u in admin.get(f"{V}/users").json()}
    try:
        assert admin.patch(f"{V}/users/{users['analyst']}", json={"is_active": False}).status_code == 200
        assert victim.get(f"{V}/models").status_code == 401
    finally:
        admin.patch(f"{V}/users/{users['analyst']}", json={"is_active": True})
    assert admin.patch(f"{V}/users/{users['admin']}", json={"role": "nurse"}).status_code >= 400
    actions = [e["action"] for e in admin.get(f"{V}/audit", params={"size": 100}).json()["items"]]
    assert "auth.login" in actions and any(a.startswith("user") for a in actions)


def test_every_route_requires_sign_in(anonymous):
    from app.main import app

    public = {"/auth/login", "/auth/refresh", "/auth/forgot-password", "/auth/reset-password"}
    checked = 0
    for path, methods in app.openapi()["paths"].items():
        if not path.startswith(V) or path.removeprefix(V) in public:
            continue
        for method in methods:
            url = path
            for part in (
                "patient_id",
                "document_id",
                "entity_id",
                "assessment_id",
                "summary_id",
                "alert_id",
                "model_id",
                "user_id",
            ):
                url = url.replace("{" + part + "}", str(uuid.uuid4()))
            assert "{" not in url
            assert anonymous.request(method, url).status_code == 401, (method, path)
            checked += 1
    assert checked > 25


def test_opening_patient_information_is_audited(login):
    admin = login("admin")
    pid = admin.get(f"{V}/patients").json()["items"][0]["id"]
    aid = admin.get(f"{V}/patients/{pid}/assessments").json()[0]["id"]
    doc = admin.get(f"{V}/patients/{pid}/records").json()[0]["id"]
    for path in (f"patients/{pid}", f"assessments/{aid}", f"records/{doc}", f"assessments/{aid}/report"):
        admin.get(f"{V}/{path}")
    actions = {e["action"] for e in admin.get(f"{V}/audit", params={"size": 10}).json()["items"]}
    assert {"patient.view", "assessment.view", "document.view", "assessment.report"} <= actions
