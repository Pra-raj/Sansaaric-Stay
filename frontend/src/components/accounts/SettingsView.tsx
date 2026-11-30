"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Avatar } from "@/components/ui/Avatar";
import { Skeleton } from "@/components/ui/Skeleton";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { AccountSidebar } from "./AccountSidebar";
import { useAuth } from "@/lib/auth-context";
import { useAuthModal } from "@/lib/auth-modal-context";
import { requestPasswordReset } from "@/lib/auth";
import { resizeProfilePhoto, saveProfilePhoto } from "@/lib/profile-photo";

/**
 * Account settings. Profile editing, password change and account deletion have
 * no backend yet, so they are shown as a "coming soon" note instead of fake
 * forms. The photo is kept on this device only; Log out and the theme switch
 * are real.
 */
export function SettingsView() {
  const { status, user, logOut, updateProfile } = useAuth();
  const { openLogin } = useAuthModal();
  const router = useRouter();

  const [photoError, setPhotoError] = useState("");
  const [photoSaving, setPhotoSaving] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState("");
  const [resetSent, setResetSent] = useState(false);
  const [resetCooldown, setResetCooldown] = useState(0);

  useEffect(() => {
    if (resetCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResetCooldown((value) => (value <= 1 ? 0 : value - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resetCooldown]);

  if (status === "loading") {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-[220px_1fr]">
          <Skeleton className="h-48 rounded-card" />
          <div className="max-w-xl space-y-4">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-40 rounded-card" />
            <Skeleton className="h-24 rounded-card" />
          </div>
        </div>
      </div>
    );
  }

  if (status === "anonymous" || !user) {
    return (
      <div className="mx-auto flex max-w-6xl flex-col items-center px-4 py-24 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-2xl">
          🔒
        </div>
        <h1 className="text-2xl font-bold">Log in to view settings</h1>
        <Button className="mt-6" onClick={openLogin}>
          Log in
        </Button>
      </div>
    );
  }

  async function handlePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError("");
    setPhotoSaving(true);
    try {
      const dataUrl = await resizeProfilePhoto(file);
      if (!user) return;
      if (!saveProfilePhoto(user.id ?? "", dataUrl)) {
        setPhotoError(
          "This browser blocked local storage, so the photo can't be saved here.",
        );
        return;
      }
      updateProfile({ photoUrl: dataUrl });
    } catch (err) {
      setPhotoError(
        err instanceof Error ? err.message : "Couldn't save that image.",
      );
    } finally {
      setPhotoSaving(false);
      e.target.value = "";
    }
  }

  async function handlePasswordReset() {
    if (!user?.email || resetLoading || resetCooldown > 0) return;
    setResetLoading(true);
    setResetError("");
    setResetSent(false);
    try {
      await requestPasswordReset(user.email);
      setResetSent(true);
      setResetCooldown(60);
    } catch (err) {
      setResetError(err instanceof Error ? err.message : "Couldn't send the reset email. Try again.");
    } finally {
      setResetLoading(false);
    }
  }

  function handleLogout() {
    logOut();
    router.push("/");
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="grid grid-cols-1 gap-8 md:grid-cols-[220px_1fr]">
        <AccountSidebar user={user} />

        <div className="max-w-xl space-y-8">
          <h1 className="text-2xl font-bold">Settings</h1>

          {/* Profile photo — local to this browser until a backend exists */}
          <section className="rounded-card border border-border/10 bg-surface p-5">
            <h2 className="mb-4 font-semibold">Profile photo</h2>
            <div className="flex items-center gap-4">
              <Avatar
                user={{
                  ...user,
                  name: user.name,
                  initials: user.initials,
                  photoUrl: user.photoUrl,
                }}
                size={56}
              />
              <div>
                <label className="block cursor-pointer text-sm font-semibold text-brand-600">
                  {photoSaving ? "Saving…" : "Change photo"}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handlePhotoChange}
                    disabled={photoSaving}
                    className="hidden"
                  />
                </label>
                <p className="text-xs text-ink-soft">
                  JPG, PNG or WebP; resized to 256 px.
                </p>
                <p className="mt-1 text-xs font-medium text-ink-soft">
                  Saved on this device only.
                </p>
              </div>
            </div>
            {photoError && (
              <p className="mt-2 text-xs font-medium text-red-600">
                {photoError}
              </p>
            )}
          </section>

          <section className="rounded-card border border-border/10 bg-surface p-5">
            <h2 className="mb-1 font-semibold">Change password</h2>
            <p className="mb-4 text-sm text-ink-soft">
              We will email a reset link to {user.email}.
            </p>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handlePasswordReset()}
              disabled={resetLoading || resetCooldown > 0}
            >
              {resetLoading
                ? "Sending…"
                : resetCooldown > 0
                  ? `Email me a reset link (${resetCooldown}s)`
                  : "Email me a reset link"}
            </Button>
            {resetSent && (
              <p role="status" className="mt-3 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                Check your email. Open the link to set a new password.{" "}
                <Link href="/reset-password" className="font-semibold text-brand-600 underline-offset-2 hover:underline">
                  Reset password page
                </Link>
              </p>
            )}
            {resetError && (
              <p role="alert" className="mt-3 text-sm text-red-600">
                {resetError}
              </p>
            )}
          </section>

          <section className="rounded-card border border-border/10 bg-surface p-5">
            <h2 className="mb-1 font-semibold">Account</h2>
            <p className="text-sm text-ink-soft">
              Editing your profile and deleting your account need a server update. They will be available soon.
            </p>
          </section>

          <section className="rounded-card border border-border/10 bg-surface p-5">
            <h2 className="mb-4 font-semibold">Appearance</h2>
            <div className="flex items-center justify-between text-sm">
              <span>Theme</span>
              <ThemeToggle />
            </div>
          </section>

          <section className="rounded-card border border-border/10 bg-surface p-5">
            <h2 className="mb-4 font-semibold">Session</h2>
            <Button variant="ghost" onClick={handleLogout}>
              Log out
            </Button>
          </section>
        </div>
      </div>
    </div>
  );
}
