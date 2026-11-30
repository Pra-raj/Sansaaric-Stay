"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Heart,
  MapPin,
  MessageCircle,
  Volume2,
  VolumeX,
  Bookmark,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useAuthModal } from "@/lib/auth-modal-context";
import { useSaved } from "@/lib/saved-context";
import {
  getReels,
  isReelsFeatureUnavailable,
  likeReel,
  trackReelEvent,
  unlikeReel,
} from "@/lib/api-client";
import type { Reel } from "@/types";
import { ReelCommentsSheet } from "./ReelCommentsSheet";

type ReelOverride = Partial<Pick<Reel, "likedByMe" | "likes" | "comments">>;

/**
 * Vertical, snap-scrolling reel feed. Only the reel that is at least 60%
 * visible plays; everything else is paused. Muted autoplay works on mobile
 * browsers; tapping the video (or the speaker button) changes the sound.
 *
 * Likes/comments are built against BACKEND-REELS-CONTRACT.md. When those
 * endpoints answer 404/405/501 the buttons are hidden for the session; a
 * count the API did not send is hidden rather than shown as 0.
 */
export function ReelsFeed({ reels: reelsProp, failed = false }: { reels?: Reel[]; failed?: boolean }) {
  const [fetchedReels, setFetchedReels] = useState<Reel[]>([]);
  const [loading, setLoading] = useState(!reelsProp);
  // Fresh server props always win; client fetch is only the no-prop fallback.
  const reels = reelsProp ?? fetchedReels;
  const feedRef = useRef<HTMLDivElement>(null);
  const videoRefs = useRef(new Map<string, HTMLVideoElement>());
  const likeBusy = useRef(new Set<string>());
  const viewed = useRef(new Set<string>());
  const impressed = useRef(new Set<string>());
  const completed = useRef(new Set<string>());
  const previousActive = useRef<string | null>(null);
  // Interactions (like/comment count) live here so fresh server props still win.
  const [overrides, setOverrides] = useState<Record<string, ReelOverride>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [muted, setMuted] = useState(true);
  // Reels are saved by hotel id, the same key used by hotel cards.
  const { isSaved: isSavedHotel, toggleSaved: toggleSavedHotel } = useSaved();
  const [likeAvailable, setLikeAvailable] = useState(true);
  const [commentsAvailable, setCommentsAvailable] = useState(true);
  const [commentsReelId, setCommentsReelId] = useState<string | null>(null);
  const [isMobile, setIsMobile] = useState(false);

  const { isLoggedIn } = useAuth();
  const { openLogin } = useAuthModal();

  // Fetch ranked reels only when no server prop is provided.
  useEffect(() => {
    if (reelsProp) return;
    getReels(20).then(
      (fetched) => {
        setFetchedReels(fetched);
        setLoading(false);
      },
      () => {
        setLoading(false);
      },
    );
  }, [reelsProp]);

  const items = reels.map((reel) => {
    const override = overrides[reel.id];
    return override ? { ...reel, ...override } : reel;
  });

  // Before the observer reports anything, the first reel is the active one.
  const currentId = activeId ?? items[0]?.id ?? null;
  // Engagement is stored against the hotel id (reel_id == hotel_id in the
  // ranking engine), not the video id used as the UI key.
  const currentItemId = items.find((reel) => reel.id === currentId)?.hotelId || currentId;

  useEffect(() => {
    const query = window.matchMedia("(max-width: 1023px)");
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  // The page is server-rendered without the guest's token, so `liked_by_me`
  // is always false there. Re-read the counts once signed in (real data only).
  useEffect(() => {
    if (!isLoggedIn) return;
    let cancelled = false;
    getReels(50)
      .then((rows) => {
        if (cancelled) return;
        const patch: Record<string, ReelOverride> = {};
        for (const row of rows) {
          if (
            row.likes === undefined &&
            row.comments === undefined &&
            row.likedByMe === undefined
          ) {
            continue;
          }
          patch[row.id] = {
            ...(row.likes !== undefined ? { likes: row.likes } : {}),
            ...(row.comments !== undefined ? { comments: row.comments } : {}),
            ...(row.likedByMe !== undefined ? { likedByMe: row.likedByMe } : {}),
          };
        }
        if (Object.keys(patch).length > 0) {
          setOverrides((current) => ({ ...patch, ...current }));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isLoggedIn]);

  // Track one impression per reel per session when it becomes active.
  useEffect(() => {
    if (!currentItemId || impressed.current.has(currentItemId)) return;
    impressed.current.add(currentItemId);
    trackReelEvent(currentItemId, "impression", { surface: "feed" });
  }, [currentItemId]);

  useEffect(() => {
    const root = feedRef.current;
    if (!root || reels.length === 0) return;
    // Without IntersectionObserver the first reel plays (list is still usable).
    if (typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            const id = entry.target.getAttribute("data-reel-id");
            if (id) setActiveId(id);
          }
        }
      },
      { threshold: [0.6] },
    );

    for (const node of root.querySelectorAll("[data-reel-id]")) observer.observe(node);
    return () => observer.disconnect();
  }, [reels]);

  // The comments sheet pauses playback on phones so it never plays behind the sheet.
  const pauseForSheet = isMobile && commentsReelId !== null;

  useEffect(() => {
    for (const [id, video] of videoRefs.current) {
      if (id === currentId && !pauseForSheet) {
        video.muted = muted;
        const playing = video.play();
        if (playing) {
          void playing.catch(() => {
            // Autoplay with sound can be blocked; fall back to silent playback.
            video.muted = true;
            setMuted(true);
            void video.play().catch(() => undefined);
          });
        }
      } else {
        video.pause();
      }
    }
  }, [currentId, muted, pauseForSheet]);

  // Count one view per reel per session through the tracked-event intake;
  // the old /reels/{id}/view endpoint does not exist on the backend.
  useEffect(() => {
    if (!currentItemId || viewed.current.has(currentItemId)) return;
    viewed.current.add(currentItemId);
    trackReelEvent(currentItemId, "view", { surface: "feed" });
  }, [currentItemId]);

  // Leaving a watched-but-unfinished reel is negative feedback (registry `skip`).
  useEffect(() => {
    const previous = previousActive.current;
    if (previous && previous !== currentItemId && viewed.current.has(previous) &&
        !completed.current.has(previous)) {
      trackReelEvent(previous, "skip", { surface: "feed" });
    }
    previousActive.current = currentItemId;
  }, [currentItemId]);

  const handleCommentsUnavailable = useCallback(() => {
    setCommentsAvailable(false);
    setCommentsReelId(null);
  }, []);

  async function toggleLike(reel: Reel) {
    if (!likeAvailable || likeBusy.current.has(reel.id)) return;
    if (!isLoggedIn) {
      openLogin();
      return;
    }

    const wasLiked = Boolean(reel.likedByMe);
    const previousLikes = reel.likes;
    likeBusy.current.add(reel.id);

    setOverrides((current) => ({
      ...current,
      [reel.id]: {
        ...current[reel.id],
        likedByMe: !wasLiked,
        likes:
          previousLikes === undefined
            ? undefined
            : Math.max(0, previousLikes + (wasLiked ? -1 : 1)),
      },
    }));

    try {
      const hotelId = reel.hotelId || reel.id;
      const count = wasLiked ? await unlikeReel(hotelId) : await likeReel(hotelId);
      // Only record engagement the backend actually accepted.
      if (!wasLiked) {
        trackReelEvent(hotelId, "like", { surface: "feed" });
      }
      setOverrides((current) => ({
        ...current,
        [reel.id]: {
          ...current[reel.id],
          likedByMe: !wasLiked,
          likes: Number.isFinite(count) ? count : previousLikes,
        },
      }));
    } catch (err) {
      setOverrides((current) => ({
        ...current,
        [reel.id]: { ...current[reel.id], likedByMe: wasLiked, likes: previousLikes },
      }));
      if (isReelsFeatureUnavailable(err)) setLikeAvailable(false);
    } finally {
      likeBusy.current.delete(reel.id);
    }
  }

  function changeCommentCount(hotelId: string, delta: number) {
    // `commentsReelId` is a hotel id; overrides are keyed by the reel's video id.
    const reel = items.find((item) => item.hotelId === hotelId || item.id === hotelId);
    if (!reel || reel.comments === undefined) return;
    const nextCount = Math.max(0, reel.comments + delta);
    setOverrides((current) => ({
      ...current,
      [reel.id]: { ...current[reel.id], comments: nextCount },
    }));
  }

  if (failed) {
    return (
      <p className="rounded-card border border-dashed border-border py-14 text-center text-sm text-ink-soft">
        Could not load videos. Please refresh the page.
      </p>
    );
  }

  if (loading) {
    return (
      <p className="rounded-card border border-dashed border-border py-14 text-center text-sm text-ink-soft">
        Loading videos…
      </p>
    );
  }

  if (items.length === 0) {
    return (
      <div className="rounded-card border border-dashed border-border py-14 text-center">
        <p className="text-sm text-ink-soft">No videos yet.</p>
        <Link
          href="/"
          className="mt-3 inline-flex items-center justify-center rounded-full border border-brand-500 px-4 py-1.5 text-sm font-semibold text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-500/10"
        >
          Back to home
        </Link>
      </div>
    );
  }

  return (
    <>
      <div
        ref={feedRef}
        className="h-[calc(100dvh-15rem)] min-h-[320px] snap-y snap-mandatory overflow-y-auto overscroll-contain rounded-card lg:mx-auto lg:h-auto lg:max-w-lg lg:snap-none lg:overflow-visible"
      >
        {items.map((reel) => {
          const isActive = currentId === reel.id;
          const isSaved = isSavedHotel(reel.hotelId || reel.id);
          return (
            <section
              key={reel.id}
              data-reel-id={reel.id}
              aria-label={reel.hotelName ? `Reel from ${reel.hotelName}` : "Stay reel"}
              onClick={(event) => {
                // Tapping the video toggles sound; buttons and links keep their job.
                if ((event.target as HTMLElement).closest("a,button")) return;
                setMuted((current) => !current);
              }}
              className="relative flex h-full w-full snap-start items-end justify-center overflow-hidden rounded-card bg-black lg:h-[75vh]"
            >
              <video
                ref={(node) => {
                  if (node) videoRefs.current.set(reel.id, node);
                  else videoRefs.current.delete(reel.id);
                }}
                src={reel.videoUrl}
                poster={reel.posterUrl || undefined}
                muted
                loop
                playsInline
                preload={isActive ? "auto" : "metadata"}
                onTimeUpdate={(event) => {
                  const video = event.currentTarget;
                  if (!video.duration || video.currentTime / video.duration < 0.9) return;
                  const id = reel.hotelId || reel.id;
                  if (completed.current.has(id)) return;
                  completed.current.add(id);
                  trackReelEvent(id, "complete", { surface: "feed" });
                }}
                className="absolute inset-0 h-full w-full object-cover"
              />

              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent"
              />

              <button
                type="button"
                onClick={() => setMuted((current) => !current)}
                aria-label={muted ? "Unmute video" : "Mute video"}
                className="absolute right-3 top-3 z-10 flex size-10 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition-colors hover:bg-black/70"
              >
                {muted ? (
                  <VolumeX aria-hidden className="size-5" />
                ) : (
                  <Volume2 aria-hidden className="size-5" />
                )}
              </button>

              {(likeAvailable || commentsAvailable) && (
                <div className="absolute bottom-28 right-3 z-10 flex flex-col items-center gap-3">
                  {likeAvailable && (
                    <button
                      type="button"
                      onClick={() => void toggleLike(reel)}
                      aria-pressed={Boolean(reel.likedByMe)}
                      aria-label={
                        reel.likedByMe
                          ? `Unlike this reel${reel.likes !== undefined ? `, ${reel.likes} likes` : ""}`
                          : `Like this reel${reel.likes !== undefined ? `, ${reel.likes} likes` : ""}`
                      }
                      className="flex flex-col items-center gap-0.5 text-white"
                    >
                      <span className="flex size-11 items-center justify-center rounded-full bg-black/45 backdrop-blur transition-colors hover:bg-black/65">
                        <Heart
                          aria-hidden
                          className={`size-5 ${reel.likedByMe ? "text-red-500" : ""}`}
                          fill={reel.likedByMe ? "currentColor" : "none"}
                        />
                      </span>
                      {reel.likes !== undefined && (
                        <span className="text-xs font-semibold tabular-nums">{reel.likes}</span>
                      )}
                    </button>
                  )}

                  {commentsAvailable && (
                    <button
                      type="button"
                      onClick={() => setCommentsReelId(reel.hotelId || reel.id)}
                      aria-label={`Comments${
                        reel.comments !== undefined ? `, ${reel.comments}` : ""
                      }`}
                      className="flex flex-col items-center gap-0.5 text-white"
                    >
                      <span className="flex size-11 items-center justify-center rounded-full bg-black/45 backdrop-blur transition-colors hover:bg-black/65">
                        <MessageCircle aria-hidden className="size-5" />
                      </span>
                      {reel.comments !== undefined && (
                        <span className="text-xs font-semibold tabular-nums">{reel.comments}</span>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      const hotelId = reel.hotelId || reel.id;
                      const wasSaved = isSavedHotel(hotelId);
                      toggleSavedHotel(hotelId);
                      if (!wasSaved) {
                        trackReelEvent(hotelId, "save", { surface: "feed" });
                      }
                    }}
                    aria-label={isSaved ? "Unsave reel" : "Save reel"}
                    className={`flex size-11 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition-colors hover:bg-black/70 ${isSaved ? "text-yellow-400" : ""}`}
                  >
                    <Bookmark
                      aria-hidden
                      className="size-5"
                      fill={isSaved ? "currentColor" : "none"}
                      stroke={isSaved ? "0" : "2.5"}
                    />
                  </button>
                </div>
              )}

              <div className="relative z-10 w-full space-y-2 p-5 pr-16 text-white">
                {reel.hotelName && (
                  <h2 className="text-lg font-bold leading-tight">{reel.hotelName}</h2>
                )}
                {reel.location && (
                  <p className="flex items-center gap-1.5 text-sm text-white/80">
                    <MapPin aria-hidden className="size-3.5 shrink-0" />
                    {reel.location}
                  </p>
                )}
                {reel.startingPrice !== undefined && reel.startingPrice > 0 && (
                  <p className="text-sm font-semibold">
                    From NPR {reel.startingPrice.toLocaleString("en-US")} / night
                  </p>
                )}
                {reel.caption && (
                  <p className="line-clamp-2 text-sm text-white/80">{reel.caption}</p>
                )}
                {reel.hotelId && (
                  <Link
                    href={`/hotels/${reel.hotelId}`}
                    onClick={() => {
                      trackReelEvent(reel.hotelId || reel.id, "click_hotel", {
                        surface: "feed",
                        hotel_id: reel.hotelId,
                      });
                    }}
                    className="mt-2 inline-flex items-center justify-center rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-white/90"
                  >
                    View stay
                  </Link>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {commentsReelId && (
        <ReelCommentsSheet
          reelId={commentsReelId}
          onClose={() => setCommentsReelId(null)}
          onCountDelta={(delta) => changeCommentCount(commentsReelId, delta)}
          onUnavailable={handleCommentsUnavailable}
        />
      )}
    </>
  );
}

export default ReelsFeed;
