import { verify as verifyPassword } from "argon2";
import jwt from "jsonwebtoken";
import type { RequestHandler } from "express";
import type { IUserRepository, UserRole } from "@scraper/application";

export class AuthService {
  constructor(
    private readonly _users: IUserRepository,
    private readonly _secret: string,
  ) {}

  async login(email: string, password: string) {
    const user = await this._users.findByEmail(email.toLowerCase());
    if (!user || !(await verifyPassword(user.passwordHash, password)))
      return null;
    const token = jwt.sign({}, this._secret, {
      subject: user.id,
      issuer: "scraper",
      audience: "scraper-ui",
      expiresIn: "1h",
      algorithm: "HS256",
    });
    return { token, user: { id: user.id, email: user.email, role: user.role } };
  }

  require(role?: UserRole): RequestHandler {
    return async (req, res, next) => {
      const authorization = req.get("authorization");
      const cookie = req.headers.cookie
        ?.split(";")
        .map((part) => part.trim())
        .find((part) => part.startsWith("session="))
        ?.slice(8);
      const token = authorization?.startsWith("Bearer ")
        ? authorization.slice(7)
        : cookie;
      if (!token) {
        res.status(401).json({ error: "Authentication required" });
        return;
      }
      let subject: string;
      try {
        const claims = jwt.verify(token, this._secret, {
          issuer: "scraper",
          audience: "scraper-ui",
          algorithms: ["HS256"],
        });
        if (typeof claims === "string" || !claims.sub)
          throw new Error("Invalid subject");
        subject = claims.sub;
      } catch {
        res.status(401).json({ error: "Invalid or expired session" });
        return;
      }
      const user = await this._users.findById(subject);
      if (!user) {
        res.status(401).json({ error: "Invalid session" });
        return;
      }
      if (role === "admin" && user.role !== "admin") {
        res.status(403).json({ error: "Admin access required" });
        return;
      }
      res.locals.user = { id: user.id, email: user.email, role: user.role };
      next();
    };
  }
}
