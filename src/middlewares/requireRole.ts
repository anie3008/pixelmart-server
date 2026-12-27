import type { NextFunction, Request, Response } from "express";
import type { UserRole } from "../types/auth.ts";

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ message: "Authentication required." });
      return;
    }

    const userRole = req.user.role as UserRole | undefined;

    if (!userRole || !allowedRoles.includes(userRole)) {
      res.status(403).json({ message: "You do not have permission to perform this action." });
      return;
    }

    next();
  };
}
