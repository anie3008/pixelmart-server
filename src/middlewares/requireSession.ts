import type { NextFunction, Request, Response } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "../config/auth.ts";
import type { AuthSession } from "../types/auth.ts";

type SessionResult = Awaited<ReturnType<typeof auth.api.getSession>>;

export async function requireSession(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const sessionResult: SessionResult = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (!sessionResult) {
      res.status(401).json({ message: "Authentication required." });
      return;
    }

    const { session, user } = sessionResult as AuthSession;

    if (user.status === "suspended") {
      res.status(403).json({ message: "Your account is suspended." });
      return;
    }

    req.user = user;
    req.session = session;
    next();
  } catch (error) {
    next(error);
  }
}
