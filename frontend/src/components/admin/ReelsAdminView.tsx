"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Building2,
  ExternalLink,
  Eye,
  Film,
  Heart,
  Loader2,
  MessageCircle,
  Pencil,
  RefreshCw,
  Trash2,
  Upload,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  deleteHotelVideo,
  getAdminReelsOverview,
  getHotelMedia,
  isReelsFeatureUnavailable,
  uploadHotelVideo,
} from "@/lib/api-client";
import { PHOTO_ACCEPT, VIDEO_ACCEPT, validatePhotoFile, validateVideoFile } from "@/lib/media-utils";
import type { AdminReelRow, HotelVideo } from "@/types";
import { PageHeader, StatCard } from "./AdminUi";
import { ReelCommentsPanel } from "./ReelCommentsPanel";

type VideoFilter = "all" | "with" | "without";

const FILTER_OPTIONS: { value: VideoFilter; label: string }[] = [
  { value: "all", label: "All hotels" },
  { value: "with", label: "With video" },
  { value: "without", label: "Without video" },
];

function rowBadge(row: AdminReelRow) {
  if (!row.video) return { label: "No video", tone: "neutral" as const };
  if (row.status === "Active") return { label: "Live", tone: "success" as const };
  return { label: "Not public", tone: "warning" as const };
}

/** Engagement line: only the counts the API actually sent. */
function EngagementLine({ row }: { row: AdminReelRow }) {
  const parts: { key: string; icon: typeof Heart; label: string; value: number }[] = [];
  if (row.likes !== undefined) {
    parts.push({ key: "likes", icon: Heart, label: "likes", value: row.likes });
  }
  if (row.comments !== undefined) {
    parts.push({ key: "comments", icon: MessageCircle, label: "comments", value: row.comments });
  }
  if (row.views !== undefined) {
    parts.push({ key: "views", icon: Eye, label: "views", value: row.views });
  }
  if (parts.length === 0) return null;
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
      {parts.map(({ key, icon: Icon, label, value }) => (
        <li key={key} className="inline-flex items-center gap-1 tabular-nums">
          <Icon aria-hidden className="size-3.5" />
          <span className="sr-only">{label}: </span>
          {value.toLocaleString("en-US")}
        </li>
      ))}
    </ul>
  );
}

interface VideoModalState {
  row: AdminReelRow;
}

/** Upload/replace modal: same fields as the hotel media panel. */
function VideoUploadModal({
  row,
  onClose,
  onSaved,
}: {
  row: AdminReelRow;
  onClose: () => void;
  onSaved: (hotelId: string, video: HotelVideo) => void;
}) {
  const isReplace = Boolean(row.video);
  const [file, setFile] = useState<File | null>(null);
  const [poster, setPoster] = useState<File | null>(null);
  const [caption, setCaption] = useState(row.video?.caption ?? "");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const posterInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    dialogRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  function pickVideo(list: FileList | null) {
    const next = list?.[0];
    if (!next) return;
    setError("");
    const problem = validateVideoFile(next);
    if (problem) {
      setError(problem);
      return;
    }
    setFile(next);
  }

  function pickPoster(list: FileList | null) {
    const next = list?.[0];
    if (!next) return;
    setError("");
    const problem = validatePhotoFile(next);
    if (problem) {
      setError(problem);
      return;
    }
    setPoster(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!file) {
      setError("Choose a video first.");
      return;
    }
    setBusy(true);
    setError("");
    setProgress(0);
    try {
      const video = await uploadHotelVideo(row.hotelId, file, {
        poster,
        caption,
        onProgress: setProgress,
      });
      if (video) onSaved(row.hotelId, video);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't upload the video. Try again.");
      setProgress(null);
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
      <button
        aria-label="Close upload dialog"
        onClick={() => !busy && onClose()}
        className="absolute inset-0 cursor-default"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reel-upload-title"
        tabIndex={-1}
        className="relative z-10 max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-card bg-surface p-5 shadow-xl outline-none sm:rounded-card"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id="reel-upload-title" className="text-lg font-semibold">
              {isReplace ? "Replace video" : "Upload video"}
            </h2>
            <p className="mt-0.5 text-xs text-ink-soft">{row.hotelName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="rounded-lg p-1.5 text-ink-soft hover:bg-bg disabled:opacity-50"
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div>
            <p className="mb-1 text-xs font-semibold">Video (MP4 or WebM, up to 100 MB)</p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => videoInputRef.current?.click()}
                disabled={busy}
                className="rounded-full border border-border px-3 py-1.5 text-xs font-semibold text-ink hover:bg-bg disabled:opacity-50"
              >
                Choose video
              </button>
              <span className="min-w-0 max-w-[16rem] truncate text-xs text-ink-soft">
                {file ? file.name : "No video selected"}
              </span>
            </div>
            <input
              ref={videoInputRef}
              type="file"
              accept={VIDEO_ACCEPT}
              disabled={busy}
              onChange={(event) => {
                pickVideo(event.target.files);
                event.target.value = "";
              }}
              className="sr-only"
            />
          </div>

          <div>
            <label htmlFor="reel-caption" className="mb-1 block text-xs font-semibold">
              Caption (optional)
            </label>
            <textarea
              id="reel-caption"
              rows={3}
              maxLength={500}
              value={caption}
              onChange={(event) => setCaption(event.target.value)}
              disabled={busy}
              placeholder="Say something about this stay…"
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-brand-500 disabled:opacity-60"
            />
            <p className="mt-1 text-right text-[11px] tabular-nums text-ink-soft">
              {caption.length}/500
            </p>
          </div>

          <div>
            <p className="text-xs font-semibold">Poster image (optional)</p>
            <p className="text-[11px] text-ink-soft">JPG, PNG or WebP up to 8 MB.</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => posterInputRef.current?.click()}
                disabled={busy}
                className="rounded-full border border-border px-3 py-1.5 text-xs font-semibold text-ink hover:bg-bg disabled:opacity-50"
              >
                Choose poster
              </button>
              {poster && (
                <>
                  <span className="min-w-0 max-w-[14rem] truncate text-xs text-ink-soft">
                    {poster.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPoster(null)}
                    disabled={busy}
                    className="text-xs font-semibold text-ink-soft hover:text-red-600 disabled:opacity-50"
                  >
                    Remove
                  </button>
                </>
              )}
            </div>
            <input
              ref={posterInputRef}
              type="file"
              accept={PHOTO_ACCEPT}
              disabled={busy}
              onChange={(event) => {
                pickPoster(event.target.files);
                event.target.value = "";
              }}
              className="sr-only"
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}

          {progress !== null && (
            <div className="text-xs text-ink-soft">
              <div className="mb-1 flex items-center justify-between">
                <span>Uploading…</span>
                <span className="tabular-nums">{progress}%</span>
              </div>
              <div
                className="h-1.5 overflow-hidden rounded-full bg-ink/10"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
                aria-label="Uploading video"
              >
                <div
                  className="h-full rounded-full bg-brand-500 transition-[width] duration-200 motion-reduce:transition-none"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-full bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
            >
              {busy && <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />}
              {isReplace ? "Replace video" : "Upload video"}
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="rounded-full px-4 py-2 text-sm font-semibold text-ink-soft hover:bg-bg disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** One card in the reels grid. */
function ReelCard({
  row,
  busy,
  confirming,
  fading,
  onAskUpload,
  onAskDelete,
  onCancelDelete,
  onDelete,
  onOpenComments,
}: {
  row: AdminReelRow;
  busy: boolean;
  confirming: boolean;
  fading: boolean;
  onAskUpload: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
  onOpenComments: () => void;
}) {
  const badge = rowBadge(row);
  return (
    <li
      className={`overflow-hidden rounded-card border border-border/20 bg-surface shadow-sm transition-opacity duration-200 motion-reduce:transition-none ${
        fading ? "opacity-0" : "opacity-100"
      }`}
    >
      <div className="relative aspect-video bg-black/5">
        {row.video?.posterUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={row.video.posterUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-brand-50 text-brand-600 dark:bg-brand-500/10">
            <Film aria-hidden className="size-8" />
          </div>
        )}
        <span className="absolute left-2 top-2">
          <Badge tone={badge.tone}>{badge.label}</Badge>
        </span>
      </div>

      <div className="space-y-2 p-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{row.hotelName}</p>
          {row.location && <p className="truncate text-xs text-ink-soft">{row.location}</p>}
        </div>

        {row.error && (
          <p className="text-xs text-amber-700">Couldn&apos;t load this hotel&apos;s media.</p>
        )}

        {row.video?.caption && (
          <p className="line-clamp-2 text-xs text-ink-soft">{row.video.caption}</p>
        )}

        <EngagementLine row={row} />

        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <button
            type="button"
            onClick={onAskUpload}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-full border border-brand-500 px-3 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-50 disabled:opacity-50 dark:hover:bg-brand-500/10"
          >
            <Upload aria-hidden className="size-3.5" />
            {row.video ? "Replace video" : "Upload video"}
          </button>

          <button
            type="button"
            disabled
            title="Caption editing isn't available yet — upload the video again to change it."
            className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-ink-soft opacity-60"
          >
            <Pencil aria-hidden className="size-3.5" />
            Edit caption
          </button>

          {row.video && row.video.id && (
            <button
              type="button"
              onClick={onOpenComments}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-ink-soft hover:bg-bg hover:text-ink disabled:opacity-50"
            >
              <MessageCircle aria-hidden className="size-3.5" />
              Comments
            </button>
          )}

          {row.video &&
            (confirming ? (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-ink-soft">
                  Delete this video? This cannot be undone.
                </span>
                <button
                  type="button"
                  onClick={onDelete}
                  disabled={busy}
                  className="rounded-full bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  Yes, delete
                </button>
                <button
                  type="button"
                  onClick={onCancelDelete}
                  disabled={busy}
                  className="rounded-full px-3 py-1.5 text-xs font-semibold text-ink-soft hover:bg-bg disabled:opacity-50"
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={onAskDelete}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-ink-soft hover:bg-bg hover:text-red-600 disabled:opacity-50"
              >
                <Trash2 aria-hidden className="size-3.5" />
                Delete video
              </button>
            ))}

          <Link
            href={`/admin/hotels/${encodeURIComponent(row.hotelId)}`}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-ink-soft hover:bg-bg hover:text-ink"
          >
            <Building2 aria-hidden className="size-3.5" />
            Open hotel
          </Link>
          <Link
            href="/reels"
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-ink-soft hover:bg-bg hover:text-ink"
          >
            <ExternalLink aria-hidden className="size-3.5" />
            View on site
          </Link>
        </div>
      </div>
    </li>
  );
}

/** Admin: every hotel's video (a reel is a hotel's video) in one place. */
export function ReelsAdminView() {
  const [rows, setRows] = useState<AdminReelRow[] | null>(null);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<VideoFilter>("all");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fadingIds, setFadingIds] = useState<Set<string>>(new Set());
  const [modal, setModal] = useState<VideoModalState | null>(null);
  const [commentsRow, setCommentsRow] = useState<AdminReelRow | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getAdminReelsOverview()
      .then((next) => {
        if (cancelled) return;
        setRows(next);
        setError("");
        setUnavailable(false);
      })
      .catch((err) => {
        if (cancelled) return;
        if (isReelsFeatureUnavailable(err)) setUnavailable(true);
        else setError("Couldn't load reels. Try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const startReload = useCallback(() => {
    setRows(null);
    setError("");
    setUnavailable(false);
    setReloadKey((key) => key + 1);
  }, []);

  const allRows = useMemo(() => rows ?? [], [rows]);

  const withVideo = allRows.filter((row) => row.video).length;
  const withoutVideo = allRows.length - withVideo;
  const hasLikes = allRows.some((row) => row.likes !== undefined);
  const hasComments = allRows.some((row) => row.comments !== undefined);
  const totalLikes = allRows.reduce((sum, row) => sum + (row.likes ?? 0), 0);
  const totalComments = allRows.reduce((sum, row) => sum + (row.comments ?? 0), 0);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRows.filter((row) => {
      const matchesQuery =
        !q || `${row.hotelName} ${row.location} ${row.video?.caption ?? ""}`.toLowerCase().includes(q);
      const matchesFilter =
        filter === "all" || (filter === "with" ? Boolean(row.video) : !row.video);
      return matchesQuery && matchesFilter;
    });
  }, [allRows, query, filter]);

  const refreshRow = useCallback(async (hotelId: string) => {
    try {
      const media = await getHotelMedia(hotelId);
      setRows((current) =>
        (current ?? []).map((row) =>
          row.hotelId === hotelId
            ? {
                ...row,
                video: media?.video ?? null,
                photoCount: media?.photos.length ?? 0,
                error: false,
              }
            : row,
        ),
      );
    } catch {
      // The action already succeeded; leave the row as it is.
    }
  }, []);

  async function removeVideo(row: AdminReelRow) {
    setConfirmId(null);
    setBusyId(row.hotelId);
    setActionError("");
    setNotice("");
    try {
      await deleteHotelVideo(row.hotelId);
      setFadingIds((current) => new Set(current).add(row.hotelId));
      window.setTimeout(() => {
        setRows((current) =>
          (current ?? []).map((item) =>
            item.hotelId === row.hotelId
              ? { ...item, video: null, likes: undefined, comments: undefined, views: undefined }
              : item,
          ),
        );
        setFadingIds((current) => {
          const next = new Set(current);
          next.delete(row.hotelId);
          return next;
        });
      }, 200);
      setNotice("Video deleted.");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Couldn't delete the video. Try again.");
    } finally {
      setBusyId(null);
    }
  }

  const loading = rows === null && !error && !unavailable;

  return (
    <div>
      <PageHeader
        title="Reels"
        description="A reel is a hotel's video. Upload, replace or remove videos in one place."
        actions={
          <button
            type="button"
            onClick={startReload}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full border border-border px-3.5 py-2 text-sm font-semibold text-ink-soft hover:bg-bg disabled:opacity-50"
          >
            <RefreshCw aria-hidden className="size-4" />
            Refresh
          </button>
        }
      />

      {unavailable ? (
        <p className="rounded-card border border-dashed border-border py-14 text-center text-sm text-ink-soft">
          Reels are not available yet. Please try again later.
        </p>
      ) : error ? (
        <div className="rounded-card border border-dashed border-border py-14 text-center">
          <p className="text-sm text-ink-soft">{error}</p>
          <button
            type="button"
            onClick={startReload}
            className="mt-3 rounded-full border border-brand-500 px-4 py-1.5 text-sm font-semibold text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-500/10"
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <StatCard label="Hotels" value={loading ? "—" : String(allRows.length)} icon={Building2} />
            <StatCard label="With video" value={loading ? "—" : String(withVideo)} icon={Video} />
            <StatCard
              label="Without video"
              value={loading ? "—" : String(withoutVideo)}
              icon={VideoOff}
            />
            {hasLikes && (
              <StatCard
                label="Total likes"
                value={loading ? "—" : totalLikes.toLocaleString("en-US")}
                icon={Heart}
              />
            )}
            {hasComments && (
              <StatCard
                label="Total comments"
                value={loading ? "—" : totalComments.toLocaleString("en-US")}
                icon={MessageCircle}
              />
            )}
          </div>

          <div className="mb-4 flex flex-wrap items-center gap-3">
            <input
              type="search"
              aria-label="Search reels"
              placeholder="Search hotel or caption"
              maxLength={100}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="w-full max-w-xs rounded-lg border border-border bg-surface px-3.5 py-2 text-sm outline-none focus:border-brand-500"
            />
            <label className="flex items-center gap-2 text-xs text-ink-soft">
              Video
              <select
                value={filter}
                onChange={(event) => setFilter(event.target.value as VideoFilter)}
                className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-brand-500"
              >
                {FILTER_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {actionError && (
            <p role="alert" className="mb-3 text-sm text-red-600">
              {actionError}
            </p>
          )}
          {notice && (
            <p role="status" className="mb-3 text-sm font-medium text-brand-600">
              {notice}
            </p>
          )}

          {loading ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <Skeleton key={n} className="h-72 rounded-card" />
              ))}
            </div>
          ) : allRows.length === 0 ? (
            <p className="rounded-card border border-dashed border-border py-14 text-center text-sm text-ink-soft">
              No hotels yet. Add a hotel first.
            </p>
          ) : visible.length === 0 ? (
            <p className="rounded-card border border-dashed border-border py-14 text-center text-sm text-ink-soft">
              No reels match these filters.
            </p>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {visible.map((row) => (
                <ReelCard
                  key={row.hotelId}
                  row={row}
                  busy={busyId === row.hotelId}
                  confirming={confirmId === row.hotelId}
                  fading={fadingIds.has(row.hotelId)}
                  onAskUpload={() => setModal({ row })}
                  onAskDelete={() => {
                    setConfirmId(row.hotelId);
                    setNotice("");
                  }}
                  onCancelDelete={() => setConfirmId(null)}
                  onDelete={() => void removeVideo(row)}
                  onOpenComments={() => setCommentsRow(row)}
                />
              ))}
            </ul>
          )}
        </>
      )}

      {modal && (
        <VideoUploadModal
          row={modal.row}
          onClose={() => setModal(null)}
          onSaved={(hotelId, video) => {
            setRows((current) =>
              (current ?? []).map((row) => (row.hotelId === hotelId ? { ...row, video } : row)),
            );
            setNotice("Video saved.");
            void refreshRow(hotelId);
          }}
        />
      )}

      {commentsRow && commentsRow.video?.id && (
        <ReelCommentsPanel
          reelId={commentsRow.video.id}
          hotelName={commentsRow.hotelName}
          onClose={() => setCommentsRow(null)}
        />
      )}
    </div>
  );
}

export default ReelsAdminView;
