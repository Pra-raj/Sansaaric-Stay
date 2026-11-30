"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, Send, Trash2, X } from "lucide-react";
import { Skeleton } from "@/components/ui/Skeleton";
import { useAuth } from "@/lib/auth-context";
import { useAuthModal } from "@/lib/auth-modal-context";
import {
  createReelComment,
  deleteReelComment,
  getReelComments,
  isReelsFeatureUnavailable,
} from "@/lib/api-client";
import type { ReelComment } from "@/types";

const MAX_COMMENT = 300;
const PAGE_SIZE = 20;
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function relativeDate(iso: string): string {
  const time = Date.parse(iso);
  if (!iso || !Number.isFinite(time)) return "";
  const minutes = Math.round((Date.now() - time) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

/**
 * Guest comments for one reel. Bottom sheet on mobile, side panel on desktop.
 * Newest first with "Load more"; optimistic add/delete with rollback.
 */
export function ReelCommentsSheet({
  reelId,
  onClose,
  onCountDelta,
  onUnavailable,
}: {
  reelId: string;
  onClose: () => void;
  /** Fired when a comment is added (+1) or deleted (-1). */
  onCountDelta: (delta: number) => void;
  /** The endpoint answered 404/405/501; hide the feature for the session. */
  onUnavailable: () => void;
}) {
  const { status, user } = useAuth();
  const { openLogin } = useAuthModal();

  const [comments, setComments] = useState<ReelComment[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fadingIds, setFadingIds] = useState<Set<string>>(new Set());
  const [ownIds, setOwnIds] = useState<Set<string>>(new Set());
  const [reloadKey, setReloadKey] = useState(0);

  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    getReelComments(reelId, 1, PAGE_SIZE)
      .then((result) => {
        if (cancelled) return;
        setComments(result.comments);
        setHasMore(result.hasMore);
        setPage(1);
        setError("");
        setUnavailable(false);
      })
      .catch((err) => {
        if (cancelled) return;
        if (isReelsFeatureUnavailable(err)) {
          setUnavailable(true);
          onUnavailable();
        } else {
          setError("Couldn't load comments. Try again.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [reelId, reloadKey, onUnavailable]);

  // Focus trap + Escape.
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

  async function loadMore() {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setError("");
    try {
      const nextPage = page + 1;
      const result = await getReelComments(reelId, nextPage, PAGE_SIZE);
      setComments((current) => [...(current ?? []), ...result.comments]);
      setPage(nextPage);
      setHasMore(result.hasMore);
    } catch (err) {
      if (isReelsFeatureUnavailable(err)) {
        setUnavailable(true);
        onUnavailable();
      } else {
        setError("Couldn't load more comments. Try again.");
      }
    } finally {
      setLoadingMore(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    if (status !== "authenticated") {
      openLogin();
      return;
    }
    if (body.length > MAX_COMMENT) return;

    const tempId = `pending-${Date.now()}`;
    const optimistic: ReelComment = {
      id: tempId,
      text: body,
      createdAt: new Date().toISOString(),
      authorName: user?.name || "You",
    };
    setText("");
    setSending(true);
    setError("");
    setComments((current) => [optimistic, ...(current ?? [])]);

    try {
      const saved = await createReelComment(reelId, body);
      setComments((current) =>
        (current ?? []).map((comment) => (comment.id === tempId ? saved : comment)),
      );
      setOwnIds((current) => new Set(current).add(saved.id));
      // Newest-first ordering shifted: re-fetch from page 1 so "Load more"
      // offsets cannot skip or duplicate comments.
      setPage(1);
      setReloadKey((key) => key + 1);
      onCountDelta(1);
    } catch (err) {
      // Roll back the optimistic comment and give the text back.
      setComments((current) => (current ?? []).filter((comment) => comment.id !== tempId));
      setText(body);
      if (isReelsFeatureUnavailable(err)) {
        setUnavailable(true);
        onUnavailable();
      } else {
        setError(err instanceof Error ? err.message : "Couldn't post the comment. Try again.");
      }
    } finally {
      setSending(false);
    }
  }

  async function remove(commentId: string) {
    setBusyId(commentId);
    setError("");
    try {
      await deleteReelComment(reelId, commentId);
      setConfirmId(null);
      setFadingIds((current) => new Set(current).add(commentId));
      window.setTimeout(() => {
        setComments((current) => (current ?? []).filter((comment) => comment.id !== commentId));
        setFadingIds((current) => {
          const next = new Set(current);
          next.delete(commentId);
          return next;
        });
        setPage(1);
        setReloadKey((key) => key + 1);
      }, 200);
      onCountDelta(-1);
    } catch (err) {
      if (isReelsFeatureUnavailable(err)) {
        setUnavailable(true);
        onUnavailable();
      } else {
        setError(err instanceof Error ? err.message : "Couldn't delete the comment. Try again.");
      }
    } finally {
      setBusyId(null);
    }
  }

  const remaining = MAX_COMMENT - text.length;

  return (
    <div className="fixed inset-0 z-50">
      <button aria-label="Close comments" onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="guest-reel-comments-title"
        tabIndex={-1}
        className="absolute inset-x-0 bottom-0 z-10 flex max-h-[85dvh] flex-col rounded-t-card bg-surface shadow-xl outline-none motion-reduce:transition-none sm:inset-y-0 sm:left-auto sm:right-0 sm:h-dvh sm:max-h-none sm:w-[26rem] sm:rounded-none"
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border/20 px-5 py-4">
          <h2 id="guest-reel-comments-title" className="text-lg font-semibold">
            Comments
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-ink-soft hover:bg-bg"
          >
            <X aria-hidden className="size-5" />
          </button>
        </header>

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
                <Skeleton key={n} className="h-16" />
              ))}
            </div>
          ) : comments.length === 0 ? (
            <p className="py-14 text-center text-sm text-ink-soft">No comments yet.</p>
          ) : (
            <>
              {error && (
                <p role="alert" className="mb-3 text-sm text-red-600">
                  {error}
                </p>
              )}
              <ul className="divide-y divide-border/20">
                {comments.map((comment) => {
                  const own = Boolean(comment.isOwn) || ownIds.has(comment.id);
                  const confirming = confirmId === comment.id;
                  const busy = busyId === comment.id;
                  const fading = fadingIds.has(comment.id);
                  const pending = comment.id.startsWith("pending-");
                  return (
                    <li
                      key={comment.id}
                      className={`py-3 transition-opacity duration-200 motion-reduce:transition-none ${
                        fading || pending ? "opacity-60" : "opacity-100"
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <p className="min-w-0 truncate text-sm font-semibold">
                          {comment.authorName}
                        </p>
                        <time
                          dateTime={comment.createdAt || undefined}
                          className="text-xs text-ink-soft"
                        >
                          {pending ? "Sending…" : relativeDate(comment.createdAt)}
                        </time>
                      </div>
                      <p className="mt-1 whitespace-pre-line break-words text-sm text-ink-soft">
                        {comment.text}
                      </p>
                      {own && !pending && (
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
                      )}
                    </li>
                  );
                })}
              </ul>

              {hasMore && (
                <div className="pt-3 text-center">
                  <button
                    type="button"
                    onClick={() => void loadMore()}
                    disabled={loadingMore}
                    className="rounded-full border border-border px-4 py-1.5 text-sm font-semibold text-ink-soft hover:bg-bg disabled:opacity-50"
                  >
                    {loadingMore ? "Loading…" : "Load more"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {!unavailable && (
          <div className="shrink-0 border-t border-border/20 px-5 py-3">
            {status === "authenticated" ? (
              <form onSubmit={submit}>
                <label htmlFor="reel-comment-input" className="sr-only">
                  Add a comment
                </label>
                <div className="flex items-end gap-2">
                  <textarea
                    id="reel-comment-input"
                    rows={1}
                    maxLength={MAX_COMMENT}
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    placeholder="Add a comment…"
                    disabled={sending}
                    className="max-h-28 min-h-10 flex-1 resize-y rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-brand-500 disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={sending || text.trim().length === 0}
                    aria-label="Send comment"
                    className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-500 text-white hover:bg-brand-600 disabled:opacity-40"
                  >
                    {sending ? (
                      <Loader2
                        aria-hidden
                        className="size-4 animate-spin motion-reduce:animate-none"
                      />
                    ) : (
                      <Send aria-hidden className="size-4" />
                    )}
                  </button>
                </div>
                <p
                  className={`mt-1 text-right text-[11px] tabular-nums ${
                    remaining < 0 ? "text-red-600" : "text-ink-soft"
                  }`}
                >
                  {text.length}/{MAX_COMMENT}
                </p>
              </form>
            ) : status === "anonymous" ? (
              <button
                type="button"
                onClick={openLogin}
                className="w-full rounded-full border border-brand-500 px-4 py-2 text-sm font-semibold text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-500/10"
              >
                Log in to comment
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

export default ReelCommentsSheet;
