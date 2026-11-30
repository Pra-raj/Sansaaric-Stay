"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Trash2, X } from "lucide-react";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  deleteAdminReelComment,
  getAdminReelComments,
  isReelsFeatureUnavailable,
} from "@/lib/api-client";
import { formatRelativeTime } from "@/lib/admin-utils";
import type { ReelComment } from "@/types";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Staff comments drawer for one reel. Right-side panel on desktop, full-screen
 * sheet on mobile. Every delete asks once inline; the row fades out on success.
 */
export function ReelCommentsPanel({
  reelId,
  hotelName,
  onClose,
}: {
  reelId: string;
  hotelName: string;
  onClose: () => void;
}) {
  const [comments, setComments] = useState<ReelComment[] | null>(null);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [query, setQuery] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fadingIds, setFadingIds] = useState<Set<string>>(new Set());
  const [reloadKey, setReloadKey] = useState(0);

  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    getAdminReelComments(reelId)
      .then((rows) => {
        if (cancelled) return;
        setComments(rows);
        setError("");
        setUnavailable(false);
      })
      .catch((err) => {
        if (cancelled) return;
        if (isReelsFeatureUnavailable(err)) setUnavailable(true);
        else setError("Couldn't load comments. Try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [reelId, reloadKey]);

  // Focus trap + Escape, per the dialog pattern used elsewhere in the app.
  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (node) => node.offsetParent !== null,
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return comments ?? [];
    return (comments ?? []).filter((comment) =>
      `${comment.authorName} ${comment.authorEmail ?? ""} ${comment.text}`
        .toLowerCase()
        .includes(q),
    );
  }, [comments, query]);

  async function remove(commentId: string) {
    setBusyId(commentId);
    setError("");
    try {
      await deleteAdminReelComment(reelId, commentId);
      setConfirmId(null);
      setFadingIds((current) => new Set(current).add(commentId));
      window.setTimeout(() => {
        setComments((current) => (current ?? []).filter((item) => item.id !== commentId));
        setFadingIds((current) => {
          const next = new Set(current);
          next.delete(commentId);
          return next;
        });
      }, 200);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete the comment. Try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
      <button aria-label="Close comments" onClick={onClose} className="absolute inset-0 cursor-default" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reel-comments-title"
        tabIndex={-1}
        className="relative z-10 flex h-dvh w-full flex-col bg-surface shadow-xl outline-none sm:max-w-md"
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border/20 px-5 py-4">
          <div className="min-w-0">
            <h2 id="reel-comments-title" className="text-lg font-semibold">
              Comments
            </h2>
            <p className="truncate text-xs text-ink-soft">{hotelName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-ink-soft hover:bg-bg"
          >
            <X aria-hidden className="size-5" />
          </button>
        </header>

        {!unavailable && (
          <div className="shrink-0 border-b border-border/20 px-5 py-3">
            <input
              type="search"
              aria-label="Search comments"
              placeholder="Search author or text"
              maxLength={100}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-brand-500"
            />
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {unavailable ? (
            <p className="py-14 text-center text-sm text-ink-soft">
              Comments are not available yet.
            </p>
          ) : error && comments === null ? (
            <div className="py-14 text-center">
              <p className="text-sm text-ink-soft">{error}</p>
              <button
                type="button"
                onClick={() => setReloadKey((key) => key + 1)}
                className="mt-3 rounded-full border border-brand-500 px-4 py-1.5 text-sm font-semibold text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-500/10"
              >
                Retry
              </button>
            </div>
          ) : comments === null ? (
            <div className="space-y-3">
              {[1, 2, 3, 4].map((n) => (
                <Skeleton key={n} className="h-20" />
              ))}
            </div>
          ) : (
            <>
              {error && (
                <p role="alert" className="mb-3 text-sm text-red-600">
                  {error}
                </p>
              )}
              {comments.length === 0 ? (
                <p className="py-14 text-center text-sm text-ink-soft">No comments yet.</p>
              ) : visible.length === 0 ? (
                <p className="py-14 text-center text-sm text-ink-soft">
                  No comments match this search.
                </p>
              ) : (
                <ul className="divide-y divide-border/20">
                  {visible.map((comment) => {
                    const confirming = confirmId === comment.id;
                    const busy = busyId === comment.id;
                    const fading = fadingIds.has(comment.id);
                    return (
                      <li
                        key={comment.id}
                        className={`py-3 transition-opacity duration-200 motion-reduce:transition-none ${
                          fading ? "opacity-0" : "opacity-100"
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <p className="min-w-0 truncate text-sm font-semibold">
                            {comment.authorName}
                          </p>
                          {comment.authorEmail && (
                            <p className="min-w-0 truncate text-xs text-ink-soft">
                              {comment.authorEmail}
                            </p>
                          )}
                          <span aria-hidden className="text-xs text-ink-soft">
                            ·
                          </span>
                          <time
                            dateTime={comment.createdAt || undefined}
                            className="text-xs text-ink-soft"
                          >
                            {comment.createdAt ? formatRelativeTime(comment.createdAt) : "Date unknown"}
                          </time>
                        </div>
                        <p className="mt-1 whitespace-pre-line break-words text-sm text-ink-soft">
                          {comment.text}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {confirming ? (
                            <>
                              <span className="text-xs text-ink-soft">
                                Delete this comment? This cannot be undone.
                              </span>
                              <button
                                type="button"
                                onClick={() => void remove(comment.id)}
                                disabled={busy}
                                className="inline-flex items-center gap-1 rounded-full bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                              >
                                {busy && (
                                  <Loader2
                                    aria-hidden
                                    className="size-3.5 animate-spin motion-reduce:animate-none"
                                  />
                                )}
                                Yes, delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmId(null)}
                                disabled={busy}
                                className="rounded-full px-3 py-1 text-xs font-semibold text-ink-soft hover:bg-bg disabled:opacity-50"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmId(comment.id)}
                              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-ink-soft hover:bg-bg hover:text-red-600"
                            >
                              <Trash2 aria-hidden className="size-3.5" />
                              Delete
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default ReelCommentsPanel;
