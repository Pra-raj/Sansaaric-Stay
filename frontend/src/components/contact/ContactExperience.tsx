"use client";

import { useState } from "react";
import { Check, Mail, MessagesSquare, Phone, Send } from "lucide-react";
import { Button } from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import { useChat } from "@/lib/chat-context";
import { isValidEmail } from "@/lib/validation";
import { FacebookIcon, InstagramIcon, TikTokIcon } from "../icons/icons";

const socialLinks = [
  {
    label: "Facebook",
    href: "https://www.facebook.com/share/1FKDJxx47K/?mibextid=wwXIfr",
    icon: FacebookIcon,
  },
  {
    label: "Instagram",
    href: "https://www.instagram.com/sansaaric.stay?stkn=bGZwcXhmMXh2cWk=",
    icon: InstagramIcon,
  },
  {
    label: "TikTok",
    href: "https://www.tiktok.com/@sansaaric.stay?_r=1&_t=ZS-99a7XLQl2Zt",
    icon: TikTokIcon,
  },
];

export function ContactExperience() {
  const { open } = useChat();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [sendError, setSendError] = useState("");

  const nameValid = name.trim().length > 1;
  const emailValid = isValidEmail(email);
  const messageValid = message.trim().length >= 10;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAttempted(true);
    setSendError("");
    if (!nameValid || !emailValid || !messageValid) return;
    setSending(true);
    try {
      // No contact endpoint exists yet, so a message opens a chat thread —
      // name and email travel as their own fields so the team sees who
      // wrote and can reply from the same inbox as the assistant.
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: message.trim(),
          name: name.trim(),
          email: email.trim(),
          new: true,
        }),
      });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      setSent(true);
    } catch {
      setSendError("Your message could not be sent. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
      <div className="neo-raised min-w-0 rounded-card p-6 md:p-8">
        {sent ? (
          <div className="space-y-3 py-6 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand-600 text-white shadow-[inset_3px_3px_8px_rgb(0_0_0/0.3)]">
              <Check className="h-7 w-7" strokeWidth={3} aria-hidden="true" />
            </div>
            <h2 className="text-lg font-bold">Message sent</h2>
            <p className="mx-auto max-w-sm text-sm leading-relaxed text-ink-soft">
              Your message is with our team. They reply from the same inbox
              as the chat assistant, so keep an eye on this site.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <h2 className="text-lg font-bold">Send a message</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                id="contact-name"
                label="Full name"
                placeholder="Anita Sharma"
                value={name}
                onChange={(e) => setName(e.target.value)}
                error={attempted && !nameValid}
                required
              />
              <Input
                id="contact-email"
                label="Email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                error={attempted && !emailValid}
                required
              />
            </div>
            <div className="flex w-full min-w-0 flex-col gap-1.5">
              <label
                htmlFor="contact-message"
                className="text-xs font-semibold uppercase tracking-wide text-ink-soft"
              >
                Message
              </label>
              <textarea
                id="contact-message"
                rows={5}
                maxLength={4000}
                placeholder="Tell us about your trip, your property, or the help you need…"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                required
                className={`neo-pressed min-h-32 w-full min-w-0 rounded-field border-2 border-transparent px-4 py-2.5 text-sm text-ink outline-none transition-shadow placeholder:text-ink-soft focus:border-brand-500/60 ${
                  attempted && !messageValid ? "border-red-500/70" : ""
                }`}
              />
              {attempted && !messageValid && (
                <p className="text-xs font-medium text-red-600">
                  Tell us a little more (10 characters minimum).
                </p>
              )}
            </div>
            {sendError && (
              <p className="text-xs font-medium text-red-600">{sendError}</p>
            )}
            <Button type="submit" disabled={sending}>
              {sending ? (
                "Sending…"
              ) : (
                <>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  Send message
                </>
              )}
            </Button>
          </form>
        )}
      </div>

      <div className="space-y-6">
        <div className="neo-raised rounded-card p-6">
          <span className="neo-sm flex h-11 w-11 items-center justify-center rounded-full text-brand-700 dark:text-brand-300">
            <MessagesSquare className="h-5 w-5" aria-hidden="true" />
          </span>
          <h2 className="mt-4 font-bold">Prefer to chat?</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">
            The assistant answers instantly, and our team picks up from the
            same thread.
          </p>
          <Button variant="secondary" className="mt-4" onClick={open}>
            Open chat
          </Button>
        </div>

        <div className="neo-raised rounded-card p-6">
          <h2 className="font-bold">Call or email</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">
            For anything urgent, reach the team directly.
          </p>
          <div className="mt-4 space-y-2 text-sm font-semibold">
            <a
              href="tel:+97714567890"
              className="flex items-center gap-2.5 text-brand-700 hover:underline dark:text-brand-300"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              <span className="tnum">+977 1 456 7890</span>
            </a>
            <a
              href="mailto:reservations@sansaaric.com"
              className="flex items-center gap-2.5 text-brand-700 hover:underline dark:text-brand-300"
            >
              <Mail className="h-4 w-4" aria-hidden="true" />
              reservations@sansaaric.com
            </a>
          </div>
        </div>

        <div className="neo-raised rounded-card p-6">
          <h2 className="font-bold">Follow along</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">
            New stays and mountain views, posted regularly.
          </p>
          <div className="mt-4 flex gap-3">
            {socialLinks.map((s) => (
              <a
                key={s.label}
                href={s.href}
                aria-label={s.label}
                className="neo-sm neo-pressable flex h-9 w-9 items-center justify-center rounded-full text-ink-soft hover:text-brand-700"
              >
                <s.icon className="h-4 w-4" />
              </a>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
