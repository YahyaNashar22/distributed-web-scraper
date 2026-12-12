import { z } from "zod";

export const ragConfig = z.object({
  RAG_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  OLLAMA_URL: z.url().default("http://localhost:11434"),
  RAG_EMBEDDING_MODEL: z.string().default("qwen3-embedding:0.6b"),
  RAG_CHAT_MODEL: z.string().default("qwen3.5:4b"),
  RAG_MODEL_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(300000)
    .default(120000),
  RAG_MAX_DISTANCE: z.coerce.number().min(0).max(2).default(0.6),
});
