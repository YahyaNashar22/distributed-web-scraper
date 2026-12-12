import { InvalidModelOutput } from "@scraper/application";
import type { IRagModel, ModelResult } from "@scraper/application";

interface OllamaConfig {
  url: string;
  embeddingModel: string;
  chatModel: string;
  timeoutMs: number;
}
export class OllamaModel implements IRagModel {
  private _identity:
    Promise<{ embedding: string; generation: string }> | undefined;
  constructor(private readonly _config: OllamaConfig) {}

  private async request(
    path: string,
    body?: unknown,
  ): Promise<Record<string, unknown>> {
    const response = await fetch(new URL(path, this._config.url), {
      ...(body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
      signal: AbortSignal.timeout(this._config.timeoutMs),
    });
    if (!response.ok)
      throw new Error(
        `Ollama ${path}: HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`,
      );
    return (await response.json()) as Record<string, unknown>;
  }

  async identity() {
    this._identity ??= this.request("/api/tags")
      .then((result) => {
        const models = result.models as { name: string; digest: string }[];
        const key = (name: string) => {
          const model = models.find((model) => model.name === name);
          if (!model)
            throw new Error(
              `Ollama model ${name} is not installed. Run ollama pull ${name}`,
            );
          return `${name}@${model.digest}`;
        };
        return {
          embedding: key(this._config.embeddingModel),
          generation: key(this._config.chatModel),
        };
      })
      .catch((error) => {
        this._identity = undefined;
        throw error;
      });
    return this._identity;
  }

  async embed(
    texts: string[],
    query = false,
  ): Promise<ModelResult<number[][]>> {
    const started = Date.now();
    const result = await this.request("/api/embed", {
      model: this._config.embeddingModel,
      input: query
        ? texts.map(
            (text) =>
              `Instruct: Retrieve League of Legends reference passages that answer the question.\nQuery: ${text}`,
          )
        : texts,
      truncate: false,
      dimensions: 1024,
      keep_alive: "30m",
      options: { num_ctx: 8192 },
    });
    const vectors = result.embeddings as number[][];
    if (
      !Array.isArray(vectors) ||
      vectors.length !== texts.length ||
      vectors.some(
        (v) => v.length !== 1024 || v.some((x) => !Number.isFinite(x)),
      )
    )
      throw new Error("Invalid 1024-dimensional embedding response");
    return {
      value: vectors,
      usage: {
        inputTokens: Number(result.prompt_eval_count ?? 0),
        outputTokens: 0,
        durationMs: Date.now() - started,
      },
    };
  }

  async generate(
    system: string,
    input: string,
    schema: Record<string, unknown>,
  ): Promise<ModelResult<unknown>> {
    const started = Date.now();
    const result = await this.request("/api/chat", {
      model: this._config.chatModel,
      messages: [
        { role: "system", content: system },
        { role: "user", content: input },
      ],
      format: schema,
      stream: false,
      think: false,
      keep_alive: "30m",
      options: { temperature: 0, seed: 42, num_ctx: 8192, num_predict: 2200 },
    });
    const message = result.message as { content: string };
    let value: unknown;
    try {
      value = JSON.parse(message.content);
    } catch {
      throw new InvalidModelOutput(
        `Model returned invalid JSON: ${message.content.slice(0, 500)}`,
        message.content,
      );
    }
    return {
      value,
      usage: {
        inputTokens: Number(result.prompt_eval_count ?? 0),
        outputTokens: Number(result.eval_count ?? 0),
        durationMs: Date.now() - started,
      },
    };
  }
}
