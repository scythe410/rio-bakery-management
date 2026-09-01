"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ArrowLeft, Mail } from "lucide-react";
import { requestPasswordReset, type PasswordResetRequestState } from "@/lib/actions/auth";

const initialState: PasswordResetRequestState = { error: null, sent: false };

export function ForgotPasswordForm() {
  const [state, formAction, pending] = useActionState(requestPasswordReset, initialState);

  return (
    <main
      className="flex min-h-screen items-center justify-center bg-neutral-50 p-6"
      style={{ fontFamily: "var(--font-outfit, var(--font-sans))" }}
    >
      <section className="w-full max-w-md rounded-[24px] bg-white p-6 shadow-sm sm:p-8">
        <Link
          href="/login"
          className="inline-flex items-center gap-2 text-sm text-neutral-600 hover:text-black"
        >
          <ArrowLeft className="h-4 w-4" /> Back to sign in
        </Link>
        <h1 className="mt-8 text-3xl font-light tracking-tight">Reset your password</h1>
        <p className="mt-2 text-sm text-neutral-500">
          Enter your account email and we&apos;ll send a reset link.
        </p>

        {state.sent ? (
          <p
            role="status"
            className="mt-6 rounded-2xl bg-green-50 px-4 py-3 text-sm text-green-700"
          >
            If an account uses this email address, a password reset link is on its way.
          </p>
        ) : (
          <form action={formAction} className="mt-6 space-y-4">
            {state.error && (
              <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700">
                {state.error}
              </p>
            )}
            <label className="block space-y-1.5" htmlFor="email">
              <span className="text-xs font-medium text-neutral-700">Email</span>
              <span className="flex items-center gap-3 rounded-full border border-neutral-200 bg-neutral-50 px-4 py-3 focus-within:border-black focus-within:bg-white">
                <Mail className="h-4 w-4 text-neutral-500" />
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                />
              </span>
            </label>
            <button
              type="submit"
              disabled={pending}
              className="inline-flex w-full items-center justify-center rounded-full bg-black px-4 py-3 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-50"
            >
              {pending ? "Sending link..." : "Send reset link"}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
