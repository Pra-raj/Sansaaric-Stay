# BACKEND-REELS-CONTRACT.md — likes, comments and views for reels

For: Subesh (backend). From: Prayag (frontend).
Thanks for the media endpoints (photos, video, `/api/reels`). The frontend is built against them. In your design a reel is the video of a hotel (`HotelVideo`), so this request only adds what is missing: **likes, comments, views and admin moderation**. Until these exist the frontend hides those features and shows "not available yet".

## 1. Models (suggested)

- `ReelLike`: `video` (FK HotelVideo), `user` (FK), `created_at`. Unique on (`video`, `user`).
- `ReelComment`: `id` (uuid or int), `video` (FK HotelVideo), `user` (FK), `text` (max 300), `created_at`.
- `HotelVideo.views_count` (int, default 0).
- A reel id in these endpoints = `HotelVideo.id` (the `id` already returned by `GET /api/reels`).

## 2. Changes to `GET /api/reels` items (add fields, keep the rest)

`likes_count`, `comments_count`, `views_count`, `liked_by_me` (`false` when not logged in).

## 3. Public endpoints

1. `POST /api/reels/{id}/view` — no login, adds 1 to `views_count`. Frontend ignores errors.
2. `POST /api/reels/{id}/like` — login. `200 {"likes": 13}`. Liking twice is fine.
3. `DELETE /api/reels/{id}/like` — login. `200 {"likes": 12}`.
4. `GET /api/reels/{id}/comments?page=&page_size=` — no login, paginated, newest first: `{"id","text","created_at","author_name"}`. `author_name` = first name or short display name. Never email.
5. `POST /api/reels/{id}/comments` — login, body `{"text": "..."}` (trim, 1–300 chars) → `201` with the comment. Please rate-limit (about 10 per minute per user).
6. `DELETE /api/reels/{id}/comments/{comment_id}` — comment owner or staff → `204`.

## 4. Admin endpoints (staff only)

1. `GET /api/admin/reels/{id}/comments?page=&page_size=` — paginated, newest first: `{"id","text","created_at","author_name","author_email"}`.
2. `DELETE /api/admin/reels/{id}/comments/{comment_id}` → `204`.

## 5. Also helpful

1. Caption edit without re-uploading the video: `PATCH /api/admin/hotels/{id}/video` with `{"caption": "..."}` → `200` with the video object.
2. A way for the admin to see hotels' videos even when the hotel is not published (today `/api/reels` shows published hotels only). The admin page can use `GET /api/hotels/{id}/media` per hotel if that works for staff on unpublished hotels; please confirm.
3. Write admin actions (video upload/delete, comment delete, review delete) to the admin activity log.
4. Errors as `{"detail": "readable message"}` with the right status (400, 401, 403, 404, 413).
5. Auth for like/comment/admin calls is `Authorization: Bearer <access token>`.
