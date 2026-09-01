"use client";

import { useActionState, useState } from "react";
import { Eye, EyeOff, Lock } from "lucide-react";
import { updatePassword, type PasswordChangeState } from "@/lib/actions/auth";

const initialState: PasswordChangeState = { error: null };

export function ResetPasswordForm() {
  const [state, formAction, pending] = useActionState(updatePassword, initialState);
  const [showPassword, setShowPassword] = useState(false);

  return (
    <main
      className="flex min-h-screen items-center justify-center bg-neutral-50 p-6"
      style={{ fontFamily: "var(--font-outfit, var(--font-sans))" }}
    >
      <section className="w-full max-w-md rounded-[24px] bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-3xl font-light tracking-tight">Choose a new password</h1>
        <p className="mt-2 text-sm text-neutral-500">
          Use at least 8 characters. You&apos;ll sign in again once it&apos;s changed.
        </p>
        <form action={formAction} className="mt-6 space-y-4">
          {state.error && (
            <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700">
              {state.error}
            </p>
          )}
          <PasswordField
            id="password"
            label="New password"
            autoComplete="new-password"
            showPassword={showPassword}
            onToggle={() => setShowPassword((value) => !value)}
          />
          <PasswordField
            id="confirmPassword"
            label="Confirm new password"
            autoComplete="new-password"
            showPassword={showPassword}
            onToggle={() => setShowPassword((value) => !value)}
          />
          <button
            type="submit"
            disabled={pending}
            className="inline-flex w-full items-center justify-center rounded-full bg-black px-4 py-3 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {pending ? "Updating password..." : "Update password"}
          </button>
        </form>
      </section>
    </main>
  );
}

function PasswordField({
  id,
  label,
  autoComplete,
  showPassword,
  onToggle,
}: {
  id: string;
  label: string;
  autoComplete: string;
  showPassword: boolean;
  onToggle: () => void;
}) {
  return (
    <label className="block space-y-1.5" htmlFor={id}>
      <span className="text-xs font-medium text-neutral-700">{label}</span>
      <span className="flex items-center gap-3 rounded-full border border-neutral-200 bg-neutral-50 px-4 py-3 focus-within:border-black focus-within:bg-white">
        <Lock className="h-4 w-4 text-neutral-500" />
        <input
          id={id}
          name={id}
          type={showPassword ? "text" : "password"}
          required
          minLength={8}
          autoComplete={autoComplete}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
        <button
          type="button"
          onClick={onToggle}
          className="text-neutral-500 hover:text-neutral-800"
          aria-label={showPassword ? "Hide password" : "Show password"}
        >
          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </span>
    </label>
  );
}
