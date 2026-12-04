import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { AuthService } from "./AuthService.js";

export function createAuthRouter(
  auth: AuthService,
  secureCookies: boolean,
): Router {
  const router = Router();
  router.post(
    "/login",
    rateLimit({
      windowMs: 60000,
      limit: 10,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
    async (req, res) => {
      const input = z
        .object({
          email: z.email().max(254),
          password: z.string().min(1).max(256),
        })
        .parse(req.body);
      const session = await auth.login(input.email, input.password);
      if (!session) {
        res.status(401).json({ error: "Invalid email or password" });
        return;
      }
      res.cookie("session", session.token, {
        httpOnly: true,
        secure: secureCookies,
        sameSite: "strict",
        maxAge: 3600000,
      });
      res.json(session);
    },
  );
  router.get("/me", auth.require(), (_req, res) => res.json(res.locals.user));
  router.post("/logout", auth.require(), (_req, res) => {
    res.clearCookie("session", {
      httpOnly: true,
      secure: secureCookies,
      sameSite: "strict",
    });
    res.sendStatus(204);
  });
  return router;
}
