import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { api, login } from "./client.mjs";

const option = (name, fallback) =>
  process.argv
    .find((arg) => arg.startsWith(`--${name}=`))
    ?.split("=")
    .slice(1)
    .join("=") ?? fallback;
const profile = option("profile", "balanced");
const modes =
  option("mode", "both") === "both" ? ["rag", "graph"] : [option("mode")];
if (
  !["compact", "balanced"].includes(profile) ||
  modes.some((mode) => !["rag", "graph"].includes(mode))
)
  throw Error("Use --profile=compact|balanced and --mode=rag|graph|both");
const questions = JSON.parse(await readFile("eval/questions.json", "utf8"));
const output = option("output", `eval/results-${profile}.json`);
let codeCommit = "source bundle";
try {
  codeCommit = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
} catch {
  /* A source ZIP need not contain Git metadata. */
}
const promptHash = createHash("sha256");
for (const name of ["extract", "answer", "rewrite", "grade"])
  promptHash.update(await readFile(`prompts/${name}.txt`));
const run = {
  codeCommit,
  promptFingerprint: promptHash.digest("hex"),
  questionsSha256: createHash("sha256")
    .update(await readFile("eval/questions.json"))
    .digest("hex"),
  startedAt: new Date().toISOString(),
  maxDistance: Number(process.env.RAG_MAX_DISTANCE ?? 0.6),
  embeddingModel: process.env.RAG_EMBEDDING_MODEL ?? "qwen3-embedding:0.6b",
  generationModel: process.env.RAG_CHAT_MODEL ?? "qwen3.5:4b",
};
const pipeline = createHash("sha256").update(
  run.promptFingerprint +
    run.questionsSha256 +
    profile +
    run.maxDistance +
    run.embeddingModel +
    run.generationModel,
);
for (const file of [
  "packages/application/src/rag/chunkDocument.ts",
  "packages/application/src/rag/ProcessAiJob.ts",
  "packages/application/src/rag/retrieval.ts",
  "packages/application/src/rag/ontology.ts",
  "packages/application/src/rag/selectorFacts.ts",
  "packages/infrastructure/src/rag/PostgresRagIndex.ts",
  "packages/infrastructure/src/rag/PostgresKnowledgeGraph.ts",
  "packages/infrastructure/src/rag/OllamaModel.ts",
])
  pipeline.update((await readFile(file, "utf8")).replace(/\r\n/g, "\n"));
run.pipelineFingerprint = pipeline.digest("hex");
let results = [];
try {
  const previous = JSON.parse(await readFile(output, "utf8"));
  if (previous.run?.pipelineFingerprint !== run.pipelineFingerprint)
    throw Error(
      "The existing output belongs to a different pipeline/configuration. Use --output=PATH for a fresh run.",
    );
  results = previous.results;
  Object.assign(run, previous.run);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
await login();
if (!process.argv.includes("--allow-background")) {
  const deadline = Date.now() + 3600000;
  while (true) {
    const state = await api("/rag/status");
    const pending = state.jobs
      .filter(
        (job) =>
          ["index", "embed", "extract"].includes(job.kind) &&
          ["pending", "processing"].includes(job.status),
      )
      .reduce((sum, job) => sum + job.count, 0);
    const index = state.indexes.find((index) => index.profile === profile);
    if (!pending && index?.embedded === index?.chunks && index?.chunks > 0)
      break;
    if (Date.now() > deadline)
      throw Error(
        "Indexing is not ready after one hour. Inspect /rag/status before evaluating.",
      );
    console.log(
      `Waiting for stable indexes: ${pending} background jobs remain.`,
    );
    await new Promise((resolve) => setTimeout(resolve, 10000));
  }
}
await login();
async function wait(job) {
  const deadline = Date.now() + 300000;
  while (Date.now() < deadline) {
    const state = await api(job.statusUrl);
    if (state.status === "completed") return state.result;
    if (state.status === "failed") throw Error(state.error);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw Error(
    `Job ${job.id} exceeded evaluation wait limit; inspect ${job.statusUrl}`,
  );
}
function summary() {
  const rows = [];
  for (const mode of modes) {
    for (const category of [...new Set(questions.map((q) => q.category))]) {
      const group = results.filter(
        (r) => r.mode === mode && r.category === category,
      );
      const answerable = group.filter((r) => r.category !== "unanswerable");
      rows.push({
        mode,
        category,
        count: group.length,
        recallAt5: answerable.length
          ? answerable.filter((r) => r.recallAt5).length / answerable.length
          : null,
        sourceCoverageAt5: answerable.length
          ? answerable.reduce((sum, r) => sum + (r.sourceCoverageAt5 ?? 0), 0) /
            answerable.length
          : null,
        correctness: group.length
          ? group.filter((r) => r.grade?.correct).length / group.length
          : null,
        correctRefusals:
          category === "unanswerable" && group.length
            ? group.filter((r) => r.answer.refused).length / group.length
            : null,
      });
    }
  }
  return rows;
}
async function save() {
  await mkdir(dirname(output), { recursive: true });
  await writeFile(
    output,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        run,
        profile,
        judge:
          "Local configured generation model; verify judgments against source evidence",
        summary: summary(),
        results,
      },
      null,
      2,
    ) + "\n",
  );
}
for (const mode of modes) {
  for (const question of questions) {
    if (
      results.some((r) => r.id === question.id && r.mode === mode && !r.error)
    )
      continue;
    results = results.filter((r) => r.id !== question.id || r.mode !== mode);
    const started = Date.now();
    try {
      const answer = await wait(
        await api("/ask", { question: question.question, mode, profile }),
      );
      const topUrls = [
        ...new Set(
          answer.retrieved.slice(0, 5).map((chunk) => chunk.sourceUrl),
        ),
      ];
      const answerDurationMs = Date.now() - started;
      const hits = question.expectedSources.filter((url) =>
        topUrls.includes(url),
      ).length;
      const grade = await wait(
        await api("/rag/grade", {
          question: question.question,
          expectedAnswer: question.expectedAnswer,
          expectedUnanswerable: question.category === "unanswerable",
          evidence: question.evidence.map(({ url, quote }) => ({
            url,
            quote: quote.slice(0, 1500),
          })),
          answer: answer.answer,
          refused: answer.refused,
        }),
      );
      results.push({
        id: question.id,
        category: question.category,
        mode,
        profile,
        question: question.question,
        expectedAnswer: question.expectedAnswer,
        expectedSources: question.expectedSources,
        recallAt5: hits > 0,
        sourceCoverageAt5: question.expectedSources.length
          ? hits / question.expectedSources.length
          : 0,
        grade,
        durationMs: Date.now() - started,
        answerDurationMs,
        answer,
      });
      console.log(
        `${profile}/${mode} ${question.id}: recall=${hits > 0} correct=${grade.correct} refused=${answer.refused}`,
      );
    } catch (error) {
      results.push({
        id: question.id,
        category: question.category,
        mode,
        profile,
        error: error.message,
        answer: { refused: false },
      });
      console.error(`${mode} ${question.id}: ${error.message}`);
    }
    await save();
  }
}
console.table(summary());
if (results.some((result) => result.error)) process.exitCode = 1;
