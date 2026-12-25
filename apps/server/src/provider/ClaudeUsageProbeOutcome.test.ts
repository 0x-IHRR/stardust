import { assert, it } from "vite-plus/test";
import * as Cause from "effect/Cause";
import * as Result from "effect/Result";

import { classifyClaudeUsageProbe } from "./ClaudeProvider.ts";

/** An SDK-style error: a built-in error class carrying an HTTP status. */
const httpError = (status: number, message: string) =>
  Object.assign(new RangeError(message), { status });

const usage = (rateLimits: unknown, available = true) =>
  ({ rate_limits_available: available, rate_limits: rateLimits }) as never;

it("reads a usage response with rate limits as ok", () => {
  assert.deepEqual(
    classifyClaudeUsageProbe(Result.succeed(usage({ five_hour: { utilization: 12 } }))),
    { outcome: "ok" },
  );
});

it("tells a response without rate limits apart from an unsupported account", () => {
  assert.deepEqual(classifyClaudeUsageProbe(Result.succeed(usage(undefined))), {
    outcome: "missing-rate-limits",
  });
  assert.deepEqual(classifyClaudeUsageProbe(Result.succeed(usage(undefined, false))), {
    outcome: "unavailable",
  });
  assert.deepEqual(classifyClaudeUsageProbe(undefined), { outcome: "unavailable" });
});

it("classifies a deadline as a timeout", () => {
  assert.deepEqual(classifyClaudeUsageProbe(Result.fail(new Cause.TimeoutError())), {
    outcome: "timeout",
  });
});

it("names the SDK error class and its HTTP status, never its message or body", () => {
  const secret = "sk-ant-secret token=abc";
  const wrapped = classifyClaudeUsageProbe(Result.fail(httpError(429, secret)));
  assert.deepEqual(wrapped, { outcome: "sdk-error", errorClass: "RangeError", httpStatus: 429 });
  assert.notInclude(JSON.stringify(wrapped), secret);

  const plain = classifyClaudeUsageProbe(Result.fail({ body: secret }));
  assert.deepEqual(plain, { outcome: "sdk-error", errorClass: "Object" });

  const nested = classifyClaudeUsageProbe(
    Result.fail(Object.assign(new TypeError(secret), { cause: { statusCode: 503 } })),
  );
  assert.deepEqual(nested, { outcome: "sdk-error", errorClass: "TypeError", httpStatus: 503 });
  assert.notInclude(JSON.stringify(nested), secret);
});
