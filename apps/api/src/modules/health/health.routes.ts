import { Request, Response } from "express";
import { Router } from "express";
import type { HealthController } from "./HealthController.js";

export function createHealthRouter(controller: HealthController): Router {
  const router = Router();

  router.get("/", (req: Request, res: Response) =>
    controller.getHealth(req, res),
  );

  return router;
}
