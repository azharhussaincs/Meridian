import { HttpResponse, http } from "msw";
import { beforeEach, expect, test, vi } from "vitest";
import { apiError, user } from "@/test/helpers";
import { server, url } from "@/test/server";
import { ApiError, api, clearToken, login, query, setSessionLostHandler } from "./api";

const session = (access_token: string) => HttpResponse.json({ access_token, user });
beforeEach(async () => {
  clearToken();
  server.use(http.post(url("/auth/login"), () => session("old")));
  await login("a", "b", true);
});

/** Accepts only the token "new", so every first call is met with 401. */
const guarded = http.get(url("/patients"), ({ request }) =>
  request.headers.get("Authorization") === "Bearer new" ? HttpResponse.json({ ok: true }) : HttpResponse.json(apiError("unauthenticated", "Sign in"), { status: 401 }),
);

test("an expired token is refreshed once for many requests, then they are repeated", async () => {
  const refresh = vi.fn(() => session("new"));
  server.use(guarded, http.post(url("/auth/refresh"), refresh));
  expect(await Promise.all([api.get("/patients"), api.get("/patients"), api.get("/patients")])).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
  expect(refresh).toHaveBeenCalledTimes(1);
});

test("a session that cannot be refreshed ends", async () => {
  const lost = vi.fn();
  setSessionLostHandler(lost);
  server.use(guarded, http.post(url("/auth/refresh"), () => new HttpResponse(null, { status: 401 })));
  await expect(api.get("/patients")).rejects.toMatchObject({ status: 401 });
  expect(lost).toHaveBeenCalledOnce();
});

test("server errors keep their message, fields and request number", async () => {
  server.use(http.post(url("/patients"), () => HttpResponse.json(apiError("validation", "Check the form", [{ field: "sex", message: "Bad" }]), { status: 422 })));
  const e = await api.post("/patients", {}).catch((x) => x);
  expect(e).toBeInstanceOf(ApiError);
  expect(e).toMatchObject({ message: "Check the form", requestId: "r1", fields: [{ field: "sex", message: "Bad" }] });
});

test("gateway and network failures read as plain sentences", async () => {
  server.use(http.get(url("/a"), () => new HttpResponse("<html>", { status: 502 })), http.get(url("/b"), () => HttpResponse.error()));
  await expect(api.get("/a")).rejects.toThrow("The service is not reachable right now.");
  await expect(api.get("/b")).rejects.toThrow("Cannot reach the server");
});

test("tokens stay out of web storage, and empty filters out of the address", () => {
  expect(localStorage.length + sessionStorage.length).toBe(0);
  expect(query({ q: "a&b", page: 1, category: "", x: null })).toBe("?q=a%26b&page=1");
});
