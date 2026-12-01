import { Router } from "express";
import type { DemoJobController } from "./DemoJobController.js";

export function createDemoJobRouter(controller: DemoJobController): Router {
  const router = Router();

  router.post("/", (req, res) => controller.enqueue(req, res));

  return router;
}
