# FRONTEND-TASKS-3.md — work order for the coding agent (OpenCode)

You are working on the **frontend only** of Sansaaric Stay (Next.js 16 App Router, React 19, TypeScript, Tailwind v4) in `frontend/`.
Read this whole file first, then do the tasks **in order, in one go**. Do not stop to ask questions: when something is unclear, take the safest reading and list it under "Decisions I made" in the final report.

## 0. Hard rules

1. **Frontend only.** Never edit anything under `backend/`. You MAY read backend files (read-only) listed in section 1. Never create, open or print `.env*` files or secrets.
2. Next.js 16 differs from older versions. Read `frontend/AGENTS.md` if it exists; for any Next API you are unsure about, read `frontend/node_modules/next/dist/docs/` first.
3. No new npm packages. React, Tailwind, lucide-react only.
4. Keep the existing style: 2 spaces, double quotes, semicolons, `@/` alias.
5. **No fake data in production.** Never invent reels, likes, comments, views or numbers.
6. Light and dark mode, 320 px phones to desktop, `motion-reduce:` variants for animation.
7. **Do not modify these protected files** (you may import from them): `src/components/home/Destination.tsx`, `DestinationCard.tsx`, `src/components/search/*`, `src/components/nav/TopNav.tsx`, `src/components/reviews/ReviewForm.tsx`, `src/components/hotel/*`, `src/components/accounts/*`, `src/components/auth/*`, `src/components/chatbot/ChatWidget.tsx`, `src/components/about/*`, `src/components/contact/*`, `src/lib/hotel-filter.ts`, `src/lib/review-utils.ts`, `src/app/(public)/booking/[id]/page.tsx`, `src/lib/theme-context.tsx`, `src/components/admin/ReviewsModerationView.tsx`.
   - `src/styles/globals.css`: append only.
   - You may edit only what the tasks say in: `src/lib/api-client.ts`, `src/types/index.ts`, `src/lib/media-utils.ts`, `src/components/home/ReelsStrip.tsx`, `src/components/video-feed/ReelsFeed.tsx`, `src/components/nav/SiteFooter.tsx`, `src/components/admin/AdminNav.tsx`, `src/components/admin/AdminShell.tsx`, `src/components/admin/HotelMediaPanel.tsx`, `src/app/(public)/reels/*`.
8. If a file mentioned below does not exist, skip that step and list it under "Skipped".

## 1. Context

- Theme tokens: `bg-bg`, `bg-surface`, `text-ink`, `text-ink-soft`, `border-border`, `brand-50/100/500/600/700`, `accent-400/500`, `rounded-card`. Card look: `rounded-card border border-border bg-surface shadow-sm`.
- Admin pages follow `src/components/admin/BookingsView.tsx` / `ReviewsModerationView.tsx` with helpers from `AdminUi.tsx`.
- Already built (reuse): `ReelsFeed.tsx`, `ReelsStrip.tsx`, `media-utils.ts`, `HotelMediaPanel.tsx`, media functions in `api-client.ts` (`getHotelMedia`, `getReels`, `uploadHotelVideo`, `deleteHotelVideo`, …; copy their XHR/auth pattern for new uploads).
- **The backend media code now exists** (merged from main). READ these first, read-only, and make the frontend match them exactly:
  `backend/hotels/urls.py`, `backend/hotels/media_serializers.py`, `backend/hotels/media_views.py`, `backend/hotels/media.py`, `backend/hotels/models.py` (HotelPhoto, HotelVideo, Hotel.amenities), `backend/reviews/models.py` + `backend/reviews/views.py` (ReviewDeletionLog).
- Verified contract (do not guess other shapes):
  - `GET /api/hotels/{id}/media` → `{ photos: [{id:int, url, order:int, alt}], video: {id, url, poster_url} | null }`
  - `GET /api/reels` → items `{ id (video id), hotel_id:int, hotel_name, location, video_url, poster_url, caption, min_price }` (**`min_price`**, not `starting_price`). **A reel is the video of a hotel.** One video per hotel.
  - Admin: `POST /api/admin/hotels/{id}/photos` (multipart `file`, optional `alt`), `PATCH …/photos/order` (`{ids:[int]}`), `DELETE …/photos/{photo_id}`, `POST /api/admin/hotels/{id}/video` (multipart `file`, optional `poster`, optional `caption`; response uses `{id,url,poster_url,caption}`), `DELETE …/video`. Read `media_views.py` for the exact status codes, error messages and whether GET exists on the admin video/photo URLs.
- **Likes, comments and views for reels do NOT exist in the backend yet.** They are requested in `BACKEND-REELS-CONTRACT.md` (read it). Build that UI against it and fail gracefully: 404/405/501 → hide the feature or show "Not available yet" (never crash, never fake numbers). A missing count is hidden, not shown as 0.

## Task 0 — Align the existing frontend with the real backend

1. In `api-client.ts` (reel + media normalizers) and `types/index.ts`: read `min_price` for the reel price (keep `starting_price` as a fallback), `order` for photo order (keep `position` as a fallback), `poster_url`, `caption`, and `hotel_id` as a string. Sort photos by `order`.
2. Photo upload: send `alt` only when given. Video upload: send `file`, optional `poster`, optional `caption`. Update `uploadHotelVideo` and `HotelMediaPanel.tsx` to add an optional caption field and an optional poster image picker (JPG/PNG/WebP up to 8 MB) next to the video picker.
3. Use the real error messages the backend returns (`detail`) instead of the generic one wherever the backend answered with 400/413; keep "Uploads are not available yet…" only for 404/405/501.
4. Amenities: if the hotel API now returns `amenities` (check `backend/hotels/serializers.py`), make `normalizeHotel` read it (list of strings) instead of always `[]`. The hotel page already hides the section when empty.

## Task 1 — Reels section visible on the home page

1. `src/components/home/ReelsStrip.tsx`: always render the section heading ("Watch reels", "See all" → `/reels`). Loading: 4 skeleton cards. Has reels: current strip (up to 8). Empty or API error: one friendly card "No reels yet. Check back soon." with a Film icon.
2. `src/components/nav/SiteFooter.tsx`: add a "Reels" link → `/reels` in the existing link column; change nothing else.
3. `src/app/(public)/reels/page.tsx` / `ReelsFeed.tsx`: add a "Back to home" button under the empty state.

## Task 2 — Admin: Reels page (`/admin/reels`)

A reel = a hotel's video, so this page manages hotel videos in one place.
1. `api-client.ts`: `getAdminReelsOverview()` → loads `getAdminHotels()` and, for each hotel, `getHotelMedia(id)` (max 5 requests at a time), returns `{ hotelId, hotelName, location, status, video: {id,url,posterUrl,caption} | null, photoCount }[]`. Failed media loads become `video: null` with an `error` flag for that row, not a page crash.
2. New `src/app/admin/reels/page.tsx` + `src/components/admin/ReelsAdminView.tsx`:
   - Tiles: hotels with a video, hotels without a video, total hotels (+ total likes/comments only when the API sends them).
   - Filters: search (hotel/caption), select (All, With video, Without video).
   - Grid of cards: poster (or Film icon block), hotel name, location, caption, a badge "Live" (hotel published and has video) or "Not public" (hotel not published) or "No video".
   - Buttons per card: **Upload video** / **Replace video** (opens a modal with the same fields as Task 0.2 and a progress bar), **Edit caption** (re-upload is the only edit the backend supports today; if `media_views.py` has no caption PATCH, show caption as read-only after upload and list it under "Backend needs"), **Delete video** (inline confirm "Delete this video? This cannot be undone."), **Open hotel** (→ `/admin/hotels/{id}`), **View on site** (→ `/reels`).
   - Loading skeleton, error state, empty state, and the "not available yet" message for 404/405/501.
3. `AdminNav.tsx`: add "Reels" (Film icon) → `/admin/reels`. `AdminShell.tsx`: add breadcrumb label `reels: "Reels"`.

## Task 3 — Admin: see likes and comments, delete comments

Build against `BACKEND-REELS-CONTRACT.md`. Until the backend ships it, the UI shows nothing broken.
1. Types: `ReelComment { id, text, createdAt, authorName, authorEmail? }`; add optional `likes`, `comments`, `views` to the reel/overview types.
2. `api-client.ts`: `getAdminReelComments(reelId)` (all pages of `GET /admin/reels/{id}/comments`), `deleteAdminReelComment(reelId, commentId)`; read `likes_count`, `comments_count`, `views_count` from `/reels` items when present.
3. In `ReelsAdminView.tsx` show ❤ likes · 💬 comments · 👁 views on a card only for the values the API sent.
4. New component `src/components/admin/ReelCommentsPanel.tsx`, opened from a "Comments" button on a card (right-side drawer on desktop, full-screen sheet on mobile): list (author, email if sent, text, relative date), search box, **Delete** with inline confirm, row fades out on success, loading skeleton, empty ("No comments yet"), error with retry; 404/405/501 → "Comments are not available yet."

## Task 4 — Guest: likes and comments on `/reels`

Edit `ReelsFeed.tsx` (add small components under `src/components/video-feed/`):
1. Action column on each reel: **Like** (heart, filled when liked, count if sent) and **Comments** (bubble, count if sent). Use the reel `id` (video id) in the endpoints from the contract.
2. Like: optimistic update with rollback; if not logged in, open the existing login modal (copy the mechanism `HotelReviewPrompt`/`TopNav` use through the auth context; do not edit those files).
3. Comments: bottom sheet on mobile, side panel on desktop (focus trap, Escape closes, `aria-modal`); newest first, "Load more" when `next` exists; input max 300 chars with counter + Send for logged-in users, "Log in to comment" otherwise; own comments show Delete (inline confirm); optimistic add with rollback.
4. Pause the playing video while the sheet is open on mobile; keep one video playing at a time.
5. If the like/comment endpoints answer 404/405/501, hide those buttons for the session.

## Task 5 — Final checks (all must pass)

Run in `frontend/`:
1. `npx tsc --noEmit`
2. `npm run lint` (no new errors; the Avatar.tsx `<img>` warning is fine)
3. `npm run build`
4. `grep -rn "lorem\|TODO" src` → no matches in new files.
5. `git status --short backend` prints nothing.

Do not weaken types (`any`, `@ts-ignore`) or disable lint rules to pass.

## Final report (print at the end)

1. Created / changed / deleted files (full paths).
2. Results of Task 5.
3. Decisions I made. 4. Skipped steps.
5. "Backend needs": everything the UI needs that the backend does not have (e.g. caption edit, likes, comments, views, admin list of hidden videos).
