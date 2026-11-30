import type { Request, Response } from "express";

export class HealthController {
  public getHealth(_req: Request, res: Response): void {
    res.status(200).json({
      status: "ok",
      uptime: process.uptime(),
      timeStamp: new Date().toISOString(),
    });
  }
}
