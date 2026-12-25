"use client";
// Password field with a show/hide toggle (login and signup). The toggle is a real button with
// an accessible label and aria-pressed, outside the <label> so the input's name stays "Password".
import { Eye, EyeOff } from "lucide-react";
import { useState, type ReactNode } from "react";
import { inputClass } from "./auth-card";

type FieldProps = {
  id: string;
  autoComplete: "current-password" | "new-password";
  minLength?: number;
  invalid?: boolean;
  hint?: ReactNode; // rendered under the input, linked with aria-describedby
};

export function PasswordField({ id, autoComplete, minLength, invalid, hint, shown, onToggle }: FieldProps & { shown: boolean; onToggle: () => void }) {
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="flex flex-col gap-1.5 text-sm font-medium">
      <label htmlFor={id}>Password</label>
      <div className="relative">
        <input
          id={id}
          name="password"
          type={shown ? "text" : "password"}
          autoComplete={autoComplete}
          minLength={minLength}
          required
          aria-invalid={invalid || undefined}
          aria-describedby={hintId}
          className={`${inputClass} pr-11`}
        />
        <button
          type="button"
          onClick={onToggle}
          aria-label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
          aria-controls={id}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-[12px] text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-paprika"
        >
          {shown ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
        </button>
      </div>
      {hint ? <span id={hintId} className="text-xs font-normal text-ink-muted">{hint}</span> : null}
    </div>
  );
}

export function PasswordInput(props: FieldProps) {
  const [shown, setShown] = useState(false);
  return <PasswordField {...props} shown={shown} onToggle={() => setShown((value) => !value)} />;
}
