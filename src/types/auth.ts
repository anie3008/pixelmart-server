import type { auth } from "../config/auth.ts";

export type AuthSession = NonNullable<
  Awaited<ReturnType<typeof auth.api.getSession>>
>;

export type AuthUser = AuthSession["user"];
export type AuthSessionRecord = AuthSession["session"];

export type UserRole = "buyer" | "seller" | "admin";

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      session?: AuthSessionRecord;
    }
  }
}
