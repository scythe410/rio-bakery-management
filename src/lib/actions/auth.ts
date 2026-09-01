"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getHomeHref } from "@/lib/nav";

export type SignInState = { error: string | null };
export type PasswordResetRequestState = { error: string | null; sent: boolean };
export type PasswordChangeState = { error: string | null };

export async function signIn(_prevState: SignInState, formData: FormData): Promise<SignInState> {
  const email = formData.get("email");
  const password = formData.get("password");

  if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
    return { error: "Email and password are required." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    return { error: "Incorrect email or password." };
  }

  // Staff (counter logins) land on Orders, not Dashboard — Dashboard is
  // outside their allowed route set (see proxy.ts), so redirecting them
  // there would just bounce through a second redirect.
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", data.user.id)
    .single();

  redirect(profile ? getHomeHref(profile.role) : "/login");
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

export async function requestPasswordReset(
  _prevState: PasswordResetRequestState,
  formData: FormData,
): Promise<PasswordResetRequestState> {
  const email = formData.get("email");
  if (typeof email !== "string" || !email.trim() || !/^\S+@\S+\.\S+$/.test(email)) {
    return { error: "Enter a valid email address.", sent: false };
  }

  const origin = (await headers()).get("origin");
  if (!origin)
    return { error: "Unable to start password recovery. Please try again.", sent: false };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: `${origin}/auth/confirm?next=/reset-password`,
  });

  // Supabase intentionally does not disclose whether the address belongs to
  // an account. Keep our response equally neutral.
  if (error) return { error: "Unable to send the recovery email. Please try again.", sent: false };
  return { error: null, sent: true };
}

export async function updatePassword(
  _prevState: PasswordChangeState,
  formData: FormData,
): Promise<PasswordChangeState> {
  const password = formData.get("password");
  const confirmPassword = formData.get("confirmPassword");
  if (typeof password !== "string" || typeof confirmPassword !== "string") {
    return { error: "Enter and confirm your new password." };
  }
  if (password.length < 8) return { error: "Your password must be at least 8 characters." };
  if (password !== confirmPassword) return { error: "The passwords do not match." };

  const supabase = await createClient();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user)
    return { error: "Your recovery link has expired. Request a new one." };

  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: error.message };

  await supabase.auth.signOut();
  redirect("/login?reset=success");
}
