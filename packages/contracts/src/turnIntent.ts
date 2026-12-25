import * as Schema from "effect/Schema";
import { ModelSelection } from "./modelSelection.ts";

const Intent = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

/**
 * One question to a small, cheap model: which of these kinds of request is this message?
 * Auto model routing asks it once per turn, when the user speaks, never during tool calls.
 */
export const TurnIntentClassificationInput = Schema.Struct({
  /** The user's message, trimmed to a few thousand characters by the client. */
  text: Schema.String.check(Schema.isMaxLength(6000)),
  /** Numbered for the classifier in this order; the answer is an index into it. */
  intents: Schema.Array(Intent).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  /** A model the user picked to classify with; null lets the server use the cheapest one. */
  modelSelection: Schema.NullOr(ModelSelection),
});
export type TurnIntentClassificationInput = typeof TurnIntentClassificationInput.Type;

export const TurnIntentClassificationOutput = Schema.Struct({
  /** Zero-based index into `intents`, or null when the message fits none of them. */
  intentIndex: Schema.NullOr(Schema.Int),
  /** The model that classified, for the routing trace. */
  model: Schema.String,
});
export type TurnIntentClassificationOutput = typeof TurnIntentClassificationOutput.Type;

export class TurnIntentClassificationError extends Schema.TaggedError<TurnIntentClassificationError>()(
  "TurnIntentClassificationError",
  { reason: Schema.Literals(["noModel", "noPrice", "classificationFailed"]) },
) {}
