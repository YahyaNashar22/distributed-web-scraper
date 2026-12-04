import express, {
  type Express,
  type Router,
  type ErrorRequestHandler,
} from "express";
import helmet from "helmet";
import { ZodError } from "zod";
import { ApplicationError } from "@scraper/application";

export interface ApplicationDependencies {
  healthRouter: Router;
  authRouter: Router;
  protectedRouter: Router;
  webDirectory?: string;
}

export class Application {
  private readonly _app: Express = express();

  constructor(dependencies: ApplicationDependencies) {
    this._app.disable("x-powered-by");
    this._app.use(helmet());
    this._app.use(express.json({ limit: "32kb" }));
    this._app.use((_req, res, next) => {
      res.setHeader("Cache-Control", "no-store");
      next();
    });
    this._app.use("/health", dependencies.healthRouter);
    this._app.use("/auth", dependencies.authRouter);
    if (dependencies.webDirectory)
      this._app.use(express.static(dependencies.webDirectory));
    this._app.use(dependencies.protectedRouter);
    this._app.use((_req, res) =>
      res.status(404).json({ error: "Route not found" }),
    );
    const errors: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
      if (res.headersSent) {
        _next(error);
        return;
      }
      if (error instanceof ZodError) {
        res
          .status(400)
          .json({ error: "Invalid request", details: error.issues });
        return;
      }
      if (error instanceof ApplicationError) {
        const statuses = {
          NOT_FOUND: 404,
          CONFLICT: 409,
          VALIDATION_ERROR: 400,
          FORBIDDEN: 403,
          UNAVAILABLE: 503,
        };
        res.status(statuses[error.code]).json({ error: error.message });
        return;
      }
      if (error instanceof SyntaxError && "body" in error) {
        res.status(400).json({ error: "Invalid JSON" });
        return;
      }
      console.error("Request failed:", error);
      res.status(500).json({ error: "Internal server error" });
    };
    this._app.use(errors);
  }

  getInstance(): Express {
    return this._app;
  }
}
