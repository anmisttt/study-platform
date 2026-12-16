import { afterEach, expect, it, vi } from "vitest";
import { ApiRequestError, authRequest } from "./client";

afterEach(() => { vi.unstubAllGlobals(); });

it.each([
  [new Response("<html>429 Too Many Requests</html>", { status: 429, headers: { "Content-Type": "text/html" } }), "Too many attempts. Please wait a minute and try again."],
  [new Response("<html>502 Bad Gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } }), "The server is temporarily unavailable. Please try again."],
  [new Response(null, { status: 500 }), "Something went wrong. Please try again."],
  [new Response("<!doctype html><html></html>", { status: 200, headers: { "Content-Type": "text/html" } }), "Something went wrong. Please try again."],
])("turns a non-JSON %# failure into a readable error", async (response, message) => {
  vi.stubGlobal("fetch", vi.fn(async () => response));
  await expect(authRequest("/sign-in/email", {})).rejects.toThrow(message);
});

it("keeps the code and sign-in methods from a JSON error", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(
    JSON.stringify({ code: "EMAIL_IN_USE", message: "This email is already in use.", methods: ["github"] }),
    { status: 422, headers: { "Content-Type": "application/json" } },
  )));
  const error = await authRequest("/sign-up/email", {}).catch((error: unknown) => error);
  expect(error).toBeInstanceOf(ApiRequestError);
  expect(error).toMatchObject({ message: "This email is already in use.", status: 422, code: "EMAIL_IN_USE", methods: ["github"] });
});
