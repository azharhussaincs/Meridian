import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { expect, test } from "vitest";
import { App } from "@/App";
import { Contributions } from "@/features/assessment";
import { AuthProvider } from "@/hooks/useAuth";
import { apiError, evidence, renderApp, user } from "@/test/helpers";
import { server, url } from "@/test/server";
import type { AnswerOutput, LlmResult } from "@/types/api";
import { AnswerCard } from "./Copilot";

const signedOut = http.post(url("/auth/refresh"), () => new HttpResponse(null, { status: 401 }));
const app = (path: string) => renderApp(<AuthProvider><App /></AuthProvider>, path);

const answer = (output: Partial<AnswerOutput>, status: LlmResult<AnswerOutput>["status"] = "ready"): LlmResult<AnswerOutput> => ({
  id: "s1", status, provider: "x", model: "m", error: null, created_at: "2026-12-31T10:00:00Z",
  output: {
    question: "How is the kidney function?", established: true, statements: [{ text: "Creatinine is rising", evidence_ids: ["E1", "E7"] }], supporting_evidence: [evidence],
    missing_information: [], generation: { provider: "ollama", model: "m", mode: "generative", notice: null, withheld_statements: 0 }, ...output,
  },
});

test("signed-out visitors reach the sign-in page, and a wrong password is explained", async () => {
  server.use(signedOut, http.post(url("/auth/login"), () => HttpResponse.json(apiError("bad", "Username or password is incorrect"), { status: 401 })));
  app("/patients");
  await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  expect(await screen.findByText("Enter your username or email address")).toBeVisible();
  await userEvent.type(screen.getByLabelText(/Username/), "admin");
  await userEvent.type(screen.getByLabelText(/Password/), "wrong");
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Username or password is incorrect");
});

test("signing in sends the username, the password and whether to be remembered", async () => {
  let sent: unknown;
  server.use(
    signedOut,
    http.get(url("/alerts"), () => HttpResponse.json([])),
    http.post(url("/auth/login"), async ({ request }) => {
      sent = await request.json();
      return HttpResponse.json({ access_token: "t", user });
    }),
  );
  app("/users");
  await userEvent.type(await screen.findByLabelText(/Username/), "admin");
  await userEvent.type(screen.getByLabelText(/Password/), "secret");
  await userEvent.click(screen.getByLabelText(/Remember me/));
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByText("You do not have access to this page")).toBeVisible();
  expect(sent).toEqual({ username: "admin", password: "secret", remember: true });
});

test("a page outside the user's role explains itself and is not in the menu", async () => {
  server.use(
    http.post(url("/auth/refresh"), () => HttpResponse.json({ access_token: "t", user })),
    http.get(url("/alerts"), () => HttpResponse.json([])),
  );
  app("/admin");
  expect(await screen.findByText("You do not have access to this page")).toBeVisible();
  expect(screen.getByRole("link", { name: "Patient Registry" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "Model Intelligence" })).toBeNull();
});

test("an unreachable server offers a retry that works", async () => {
  server.use(http.post(url("/auth/refresh"), () => HttpResponse.error()));
  app("/");
  const retry = await screen.findByRole("button", { name: /try again/i });
  server.use(signedOut);
  await userEvent.click(retry);
  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("citations link to their source, and unknown ones are not shown", () => {
  renderApp(<AuthProvider><AnswerCard answer={answer({})} /></AuthProvider>);
  const link = screen.getByRole("link", { name: "Source 1" });
  expect(document.querySelector(`[id="${link.getAttribute("href")!.slice(1)}"]`)).toHaveTextContent("Creatinine rose from 90 to 184");
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(screen.getByText(/Written by m \(ollama\)/)).toBeVisible();
});

test("an unanswerable question says so and still shows what was checked", () => {
  renderApp(<AuthProvider><AnswerCard answer={answer({ established: false, statements: [], missing_information: ["No imaging report"] })} /></AuthProvider>);
  expect(screen.getByText("The available records do not establish an answer to this question.")).toBeVisible();
  expect(screen.getByText("Closest records checked")).toBeVisible();
  expect(screen.getByText("No imaging report")).toBeVisible();
});

test("factors state their direction in words and missing inputs are left out", async () => {
  const c = (feature: string, contribution: number, observed = true) => ({ feature, label: feature, value: observed ? 1 : null, unit: "mmol/L", contribution, observed });
  renderApp(<Contributions items={[c("Lactate", 0.8), c("Albumin", -0.3), c("Urea", 0.2, false)]} />);
  const rows = screen.getAllByRole("listitem");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent(/Lactate.*raises the estimate/);
  expect(rows[1]).toHaveTextContent(/Albumin.*lowers the estimate/);
  await waitFor(() => expect(screen.queryByText("Urea")).toBeNull());
});
