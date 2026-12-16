import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AuthPage from "./authPage";

function response(payload: unknown, status = 200) { return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } }); }
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).endsWith("/auth-options")
    ? response({ google: false, github: true, email: true })
    : response({ code: "EMAIL_IN_USE", message: "This email is already in use.", methods: ["github"] }, 422)));
});
afterEach(() => { vi.unstubAllGlobals(); });

it("offers only the sign-in methods the existing account has when the email is in use", async () => {
  render(<MemoryRouter initialEntries={["/register"]}><AuthPage mode="register" /></MemoryRouter>);
  await screen.findByRole("button", { name: "Continue with GitHub" });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "octo@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  const alert = within(await screen.findByRole("alert"));
  expect(alert.getByText(/This email is already in use/)).toBeInTheDocument();
  expect(alert.getByRole("button", { name: "GitHub" })).toBeInTheDocument();
  expect(alert.queryByRole("link", { name: "your password" })).not.toBeInTheDocument();
});

it("offers sign-in or a password reset when the email in use has a password", async () => {
  vi.mocked(fetch).mockImplementation(async url => String(url).endsWith("/auth-options")
    ? response({ google: false, github: true, email: true })
    : response({ code: "EMAIL_IN_USE", message: "This email is already in use.", methods: ["credential"] }, 422));
  render(<MemoryRouter initialEntries={["/register"]}><AuthPage mode="register" /></MemoryRouter>);
  await screen.findByRole("button", { name: "Continue with GitHub" });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "owner@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("This email is already in use. Sign in with your password, or reset it.");
  expect(within(alert).getByRole("link", { name: "your password" })).toHaveAttribute("href", "/login?email=owner%40example.com&returnTo=%2Fprofile");
  expect(within(alert).getByRole("link", { name: "reset it" })).toHaveAttribute("href", "/forgot-password?email=owner%40example.com&returnTo=%2Fprofile");
});

it("lists the password and GitHub together when the email in use has both", async () => {
  vi.mocked(fetch).mockImplementation(async url => String(url).endsWith("/auth-options")
    ? response({ google: false, github: true, email: true })
    : response({ code: "EMAIL_IN_USE", message: "This email is already in use.", methods: ["credential", "github"] }, 422));
  render(<MemoryRouter initialEntries={["/register"]}><AuthPage mode="register" /></MemoryRouter>);
  await screen.findByRole("button", { name: "Continue with GitHub" });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "owner@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("This email is already in use. Sign in with your password or GitHub, or reset it.");
  expect(within(alert).getByRole("link", { name: "your password" })).toBeInTheDocument();
  expect(within(alert).getByRole("button", { name: "GitHub" })).toBeInTheDocument();
});

it("offers Google for a Google-only account and starts Google sign-in from it", async () => {
  vi.mocked(fetch).mockImplementation(async url => String(url).endsWith("/auth-options")
    ? response({ google: true, github: true, email: true })
    : String(url).endsWith("/sign-in/social")
      ? response({ message: "Sign-in failed." }, 500)
      : response({ code: "EMAIL_IN_USE", message: "This email is already in use.", methods: ["google"] }, 422));
  render(<MemoryRouter initialEntries={["/register"]}><AuthPage mode="register" /></MemoryRouter>);
  await screen.findByRole("button", { name: "Continue with Google" });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "goo@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("This email is already in use. Sign in with Google, or use a different one.");
  expect(within(alert).queryByRole("button", { name: "GitHub" })).not.toBeInTheDocument();
  fireEvent.click(within(alert).getByRole("button", { name: "Google" }));
  await screen.findByText("Sign-in failed.");
  const social = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith("/sign-in/social"));
  expect(JSON.parse(String(social?.[1]?.body))).toMatchObject({ provider: "google" });
});

it("falls back to setting a password when the server doesn't offer the account's provider", async () => {
  vi.mocked(fetch).mockImplementation(async url => String(url).endsWith("/auth-options")
    ? response({ google: false, github: true, email: true })
    : response({ code: "EMAIL_IN_USE", message: "This email is already in use.", methods: ["google"] }, 422));
  render(<MemoryRouter initialEntries={["/register"]}><AuthPage mode="register" /></MemoryRouter>);
  await screen.findByRole("button", { name: "Continue with GitHub" });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "goo@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("This email is already in use. Set a password to sign in, or use a different one.");
  expect(within(alert).queryByRole("button", { name: "Google" })).not.toBeInTheDocument();
  expect(within(alert).getByRole("link", { name: "Set a password" })).toHaveAttribute("href", "/forgot-password?email=goo%40example.com&returnTo=%2Fprofile");
});

it("points password sign-in on a GitHub-only account to GitHub or setting a password", async () => {
  vi.mocked(fetch).mockImplementation(async url => String(url).endsWith("/auth-options")
    ? response({ google: false, github: true, email: true })
    : response({ code: "NO_PASSWORD", message: "This account doesn't have a password.", methods: ["github"] }, 401));
  render(<MemoryRouter initialEntries={["/login"]}><AuthPage mode="login" /></MemoryRouter>);
  await screen.findByRole("button", { name: "Continue with GitHub" });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "octo@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  const alert = within(await screen.findByRole("alert"));
  expect(alert.getByText(/This account signs in with/)).toHaveTextContent("This account signs in with GitHub. Continue with GitHub, or set a password by email.");
  expect(alert.getByRole("button", { name: "GitHub" })).toBeInTheDocument();
  expect(alert.getByRole("link", { name: "set a password" })).toHaveAttribute("href", "/forgot-password?email=octo%40example.com&returnTo=%2Fprofile");
});

it.each([
  ["access_denied", "Sign-in was canceled."],
  ["TOKEN_EXPIRED", "This link is invalid or has expired. Request a new email."],
  ["something_new", "Sign-in failed. Please try again."],
  ["__proto__", "Sign-in failed. Please try again."],
])("shows a message for the %s redirect error", async (code, message) => {
  render(<MemoryRouter initialEntries={[`/login?error=${code}`]}><AuthPage mode="login" /></MemoryRouter>);
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
});
