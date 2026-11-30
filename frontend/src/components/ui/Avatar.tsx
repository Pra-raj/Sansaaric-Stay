import type { AuthUser } from "../../lib/auth-context";

export function Avatar({ user, size = 36 }: { user: AuthUser; size?: number }) {
  const style = { width: size, height: size };
  // First letter of the name (or the email when there is no name); never "?".
  const source = user.name?.trim() || user.email?.trim() || "S";
  const initial = source.charAt(0).toUpperCase();

  if (user.photoUrl) {
    return (
      <img
        src={user.photoUrl}
        alt={user.name}
        className="rounded-full object-cover"
        style={style}
      />
    );
  }

  return (
    <span
      style={style}
      className="flex items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-600"
    >
      {initial}
    </span>
  );
}
