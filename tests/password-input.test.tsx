// Show/hide password toggle on login and signup: an accessible button, both states (no DB).
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PasswordField, PasswordInput } from "../components/password-input";

const noop = () => {};

describe("password show/hide toggle", () => {
  it("hidden by default: a password input and a 'Show password' button", () => {
    const html = renderToStaticMarkup(<PasswordInput id="pw" autoComplete="current-password" />);
    expect(html).toContain('type="password"');
    expect(html).toContain('<label for="pw">Password</label>');
    expect(html).toContain('aria-label="Show password"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('aria-controls="pw"');
    expect(html).toContain('type="button"'); // never submits the form
  });

  it("shown: a text input and a 'Hide password' button", () => {
    const html = renderToStaticMarkup(<PasswordField id="pw" autoComplete="new-password" minLength={8} shown onToggle={noop} hint="At least 8 characters." />);
    expect(html).toContain('type="text"');
    expect(html).toContain('aria-label="Hide password"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-describedby="pw-hint"');
    expect(html).toContain('minLength="8"');
  });

  it("login and signup both use it", () => {
    expect(readFileSync("app/login/page.tsx", "utf8")).toContain("<PasswordInput");
    expect(readFileSync("app/signup/page.tsx", "utf8")).toContain("<PasswordInput");
  });
});
