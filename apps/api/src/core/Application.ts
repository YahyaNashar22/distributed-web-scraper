import express, { type Express, type Router } from "express";

export interface ApplicationDependencies {
  healthRouter: Router;
}

export class Application {
  private readonly _app: Express;

  constructor(private readonly _dependencies: ApplicationDependencies) {
    this._app = express();

    this.configureMiddleware();
    this.configureRoutes();
    this.configureErrorHandling();
  }

  private configureMiddleware(): void {
    this._app.disable("x-powered-by");

    this._app.use(express.json({ limit: "16kb" }));
  }

  private configureRoutes(): void {
    this._app.use("/health", this._dependencies.healthRouter);
  }

  private configureErrorHandling(): void {
    // TODO: Implement this
  }

  public getInstance(): Express {
    return this._app;
  }
}
