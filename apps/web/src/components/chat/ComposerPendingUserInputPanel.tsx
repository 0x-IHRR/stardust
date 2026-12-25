import { type RuntimeRequestId, type ScopedThreadRef } from "@t3tools/contracts";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { uiText } from "../../i18n";
import "../workdesk/judgmentCard.css";
import { useGT } from "gt-react";
import { memo, use, useEffect, useEffectEvent, useRef, useState } from "react";
import { BackgroundThreadContext } from "./backgroundThread";
import { useStableCallback } from "~/hooks/useStableCallback";
import { type PendingUserInput } from "../../session-logic";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import { derivePendingUserInputProgress } from "../../pendingUserInput";
import { CheckboxMark } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Kbd } from "../ui/kbd";
import { cn } from "~/lib/utils";
import { isEditableFocused } from "~/lib/editableFocus";
import { isInSideChatPane } from "~/lib/sideChatPane";
import { ComposerBanner } from "./ComposerBanner";
import ChatMarkdown from "../ChatMarkdown";

const RECOMMENDED_MARK = /\s*[（(]\s*(?:recommended|推荐)\s*[)）]\s*$/i;

interface PendingUserInputPanelProps {
  pendingUserInputs: PendingUserInput[];
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  disabled?: boolean;
  respondingRequestIds: RuntimeRequestId[];
  answers: Record<string, PendingUserInputDraftAnswer>;
  questionIndex: number;
  onToggleOption: (questionId: string, optionValue: string) => void;
  onAdvance: () => void;
  onDismiss: (requestId: RuntimeRequestId) => void;
}

export const ComposerPendingUserInputPanel = memo(function ComposerPendingUserInputPanel({
  pendingUserInputs,
  cwd,
  threadRef,
  disabled = false,
  respondingRequestIds,
  answers,
  questionIndex,
  onToggleOption,
  onAdvance,
  onDismiss,
}: PendingUserInputPanelProps) {
  if (pendingUserInputs.length === 0) return null;
  const activePrompt = pendingUserInputs[0];
  if (!activePrompt) return null;

  return (
    <ComposerPendingUserInputCard
      key={activePrompt.requestId}
      prompt={activePrompt}
      cwd={cwd}
      threadRef={threadRef}
      disabled={disabled}
      isResponding={respondingRequestIds.includes(activePrompt.requestId)}
      answers={answers}
      questionIndex={questionIndex}
      onToggleOption={onToggleOption}
      onAdvance={onAdvance}
      onDismiss={onDismiss}
    />
  );
});

const ComposerPendingUserInputCard = memo(function ComposerPendingUserInputCard({
  prompt,
  cwd,
  threadRef,
  disabled,
  isResponding,
  answers,
  questionIndex,
  onToggleOption,
  onAdvance,
  onDismiss,
}: {
  prompt: PendingUserInput;
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  disabled: boolean;
  isResponding: boolean;
  answers: Record<string, PendingUserInputDraftAnswer>;
  questionIndex: number;
  onToggleOption: (questionId: string, optionValue: string) => void;
  onAdvance: () => void;
  onDismiss: (requestId: RuntimeRequestId) => void;
}) {
  const gt = useGT();
  // Message-mode requests remain answerable after their provider turn ends.
  const canRespond = prompt.responseCapability !== "not_resumable";
  const responseDisabled = disabled || isResponding || !canRespond;
  const autoAdvanceTimerRef = useRef<number | null>(null);
  const advance = useStableCallback(onAdvance);
  const [optimisticSingleSelect, setOptimisticSingleSelect] = useState<{
    questionId: string;
    optionValue: string;
  } | null>(null);
  const [collapsedQuestionId, setCollapsedQuestionId] = useState<string | null>(null);
  // Keep question identity stable for its shortcut listener.
  const progress = derivePendingUserInputProgress(prompt.questions, answers, questionIndex);
  const activeQuestion = progress.activeQuestion;
  const customAnswerActive = progress.customAnswer.trim().length > 0;
  // Read before later hooks to preserve the question's compiler cache.
  const draftSelectedOptions = activeQuestion?.options.map(
    (option) =>
      !customAnswerActive && progress.selectedOptionValues.includes(option.value ?? option.label),
  );
  const isCollapsed = collapsedQuestionId !== null && collapsedQuestionId === activeQuestion?.id;

  if (
    optimisticSingleSelect &&
    activeQuestion &&
    !activeQuestion.multiSelect &&
    (optimisticSingleSelect.questionId !== activeQuestion.id ||
      (!customAnswerActive &&
        progress.selectedOptionValues.includes(optimisticSingleSelect.optionValue)))
  ) {
    setOptimisticSingleSelect(null);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the auto-advance timer when the question changes, input is disabled, or the panel unmounts
  useEffect(() => {
    const clearAutoAdvance = () => {
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
    };
    if (responseDisabled || isCollapsed) clearAutoAdvance();
    return clearAutoAdvance;
  }, [activeQuestion?.id, responseDisabled, isCollapsed]);

  const handleOptionSelection = (questionId: string, optionValue: string, fromShortcut = false) => {
    if (responseDisabled) return;
    if (activeQuestion?.multiSelect) {
      onToggleOption(questionId, optionValue);
      return;
    }
    setOptimisticSingleSelect({ questionId, optionValue });
    onToggleOption(questionId, optionValue);
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
    }
    // Several questions keep their 「提交」, and a stray digit key must never send an answer.
    if (progress.isLastQuestion && (fromShortcut || prompt.questions.length > 1)) return;
    autoAdvanceTimerRef.current = window.setTimeout(() => {
      autoAdvanceTimerRef.current = null;
      advance();
    }, 200);
  };

  // Typing a custom answer supersedes a click still waiting for auto-advance.
  useEffect(() => {
    if (customAnswerActive && autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  }, [customAnswerActive]);

  const selectOptionFromShortcut = useEffectEvent(handleOptionSelection);
  const backgroundThread = use(BackgroundThreadContext);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes a document keydown listener for digit shortcuts while a question is answerable
  useEffect(() => {
    if (!activeQuestion || responseDisabled || isCollapsed || backgroundThread) return;
    const handler = (event: globalThis.KeyboardEvent) => {
      if (event.repeat || event.isComposing || event.keyCode === 229) return;
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (isInSideChatPane(target) || isEditableFocused(target)) return;
      if (
        target instanceof HTMLElement &&
        target.closest(
          '[role="dialog"], [aria-modal="true"], [role="menu"], [role="combobox"], [data-slot$="popup"]',
        )
      ) {
        return;
      }
      const digit = Number.parseInt(event.key, 10);
      if (Number.isNaN(digit) || digit < 1 || digit > 9) return;
      const optionIndex = digit - 1;
      if (optionIndex >= activeQuestion.options.length) return;
      const option = activeQuestion.options[optionIndex];
      if (!option) return;
      event.preventDefault();
      selectOptionFromShortcut(activeQuestion.id, option.value ?? option.label, true);
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [activeQuestion, backgroundThread, isCollapsed, responseDisabled]);

  if (!activeQuestion) {
    return null;
  }

  const promptDirection = markdownProseDirection(
    prompt.questions
      .flatMap((question) => [
        question.header,
        question.question,
        ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );
  const questionTextAlign = promptDirection === "rtl" ? "text-right" : "text-left";

  // Only what the question itself says is suggested; nothing is made up.
  const options = activeQuestion.options.map((option, index) => {
    const value = option.value ?? option.label;
    const label = option.label.replace(RECOMMENDED_MARK, "");
    return {
      option,
      index,
      value,
      label,
      recommended: label !== option.label,
      description: option.description === option.label ? undefined : option.description,
      selected:
        (optimisticSingleSelect?.questionId === activeQuestion.id &&
          optimisticSingleSelect.optionValue === value) ||
        draftSelectedOptions?.[index] === true,
    };
  });
  // One pick among a few short answers: plain buttons, and pressing one answers.
  const asButtons =
    prompt.questions.length === 1 &&
    !activeQuestion.multiSelect &&
    options.length > 0 &&
    options.length <= 3 &&
    options.every(
      (entry) =>
        entry.label.length <= 14 &&
        !entry.option.preview &&
        (entry.recommended || !entry.description),
    );
  const suggested = options.find((entry) => entry.recommended);

  return (
    <Collapsible
      onKeyDownCapture={(event) => {
        if (
          (event.key === "Enter" || event.key === " ") &&
          (event.repeat || event.nativeEvent.isComposing || event.keyCode === 229)
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      dir={promptDirection}
      open={!isCollapsed}
      onOpenChange={(open) => {
        setCollapsedQuestionId(open ? null : activeQuestion.id);
      }}
    >
      <CollapsibleTrigger
        render={<ComposerBanner.Row render={<button type="button" />} />}
        title={
          isCollapsed
            ? gt("Show the question and its options")
            : gt("Hide the question and its options")
        }
        data-pending-user-input-toggle={isCollapsed ? "collapsed" : "expanded"}
        className="px-4 py-1.5"
      >
        <ComposerBanner.Content>
          <span
            data-question-header=""
            className={cn("jc-tag min-w-0", isCollapsed ? "max-w-1/2 truncate" : "wrap-anywhere")}
            dir={textDirection(activeQuestion.header)}
          >
            {activeQuestion.header.trim() === "Question"
              ? uiText("Your call")
              : activeQuestion.header}
          </span>
          {isCollapsed ? (
            <>
              <ComposerBanner.Separator />
              <span
                className={cn("min-w-0 flex-1 truncate text-secondary-label", questionTextAlign)}
                dir={markdownProseDirection(activeQuestion.question)}
              >
                {activeQuestion.question}
              </span>
            </>
          ) : null}
        </ComposerBanner.Content>
        <ComposerBanner.Actions className="gap-0">
          {prompt.questions.length > 1 ? (
            <ComposerBanner.Count>
              {questionIndex + 1}/{prompt.questions.length}
            </ComposerBanner.Count>
          ) : null}
          <span className="px-1 text-muted-foreground" data-question-later="">
            {isCollapsed ? uiText("Expand question") : uiText("Later")}
          </span>
          <ComposerBanner.ToggleIcon expanded={!isCollapsed} />
          {prompt.dismissible ? (
            <ComposerBanner.Dismiss
              render={<span role="button" tabIndex={0} />}
              aria-label={gt("Dismiss question without answering")}
              title={gt("Dismiss question without answering")}
              disabled={isResponding}
              data-pending-user-input-dismiss
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onDismiss(prompt.requestId);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                event.stopPropagation();
                onDismiss(prompt.requestId);
              }}
            />
          ) : null}
        </ComposerBanner.Actions>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ComposerBanner.Scroll>
          <ComposerBanner.Body className="ps-6 pe-4 pb-1 wrap-anywhere sm:ps-5.5">
            <div data-question-text="">
              <ChatMarkdown
                text={activeQuestion.question}
                cwd={cwd}
                threadRef={threadRef}
                lineBreaks
                className={cn("pt-0.5 text-foreground/85", questionTextAlign)}
              />
            </div>
            {suggested ? (
              <p className="jc-rec">
                <b>{uiText("Suggested: {label}.", { label: suggested.label })}</b>
                {asButtons ? suggested.description : null}
              </p>
            ) : null}
            {asButtons ? (
              <div className="jc-acts pb-1">
                {options
                  .toSorted((a, b) => Number(a.recommended) - Number(b.recommended))
                  .map((entry) => (
                    <button
                      key={`${activeQuestion.id}:${entry.value}`}
                      type="button"
                      className="jc-btn"
                      data-primary={entry.recommended ? "" : undefined}
                      aria-pressed={entry.selected}
                      disabled={disabled || isResponding}
                      onClick={(event) => {
                        if (event.detail > 1) return;
                        handleOptionSelection(activeQuestion.id, entry.value);
                      }}
                    >
                      <span data-question-option-title="" dir={textDirection(entry.label)}>
                        {entry.label}
                      </span>
                    </button>
                  ))}
              </div>
            ) : (
              /* Rows span the header row's width so the radios align with the question text and the shortcut column sits under the dismiss button. */
              <div className="-ms-2 mt-1.5 sm:-ms-1.5">
                {options.map(({ option, index, value, label, recommended, selected }) => {
                  const className = cn(
                    questionTextAlign,
                    "group flex w-full items-start gap-2.5 rounded-[9px] bg-transparent py-1.5 ps-2 sm:ps-1.5 outline-none transition-colors duration-(--motion-swap) focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary/25",
                    selected ? "text-foreground" : "text-foreground/70 hover:bg-muted/30",
                    (disabled || isResponding) && "opacity-50 cursor-not-allowed",
                    !disabled && !isResponding && "cursor-pointer",
                  );
                  // The h-5 slots match the label's line box, so the indicator and shortcut stay on its first line.
                  const content = (
                    <>
                      <span className="pointer-events-none flex h-5 shrink-0 items-center">
                        {activeQuestion.multiSelect ? (
                          <CheckboxMark checked={selected} variant="contrast" />
                        ) : (
                          <OptionRadio checked={selected} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                        <span className="text-sm font-medium" dir={textDirection(label)}>
                          <span data-question-option-title="">{label}</span>
                          {recommended ? (
                            <em className="ms-2 text-2xs not-italic text-muted-foreground">
                              {uiText("Recommended")}
                            </em>
                          ) : null}
                        </span>
                        {option.description && option.description !== option.label ? (
                          <span
                            data-question-option-description=""
                            className="text-secondary-label text-2xs"
                            dir={textDirection(option.description)}
                          >
                            {option.description}
                          </span>
                        ) : null}
                      </div>
                      {index < 9 ? (
                        <span
                          data-question-option-number=""
                          className="flex h-5 w-7 shrink-0 items-center justify-center sm:w-6"
                        >
                          <Kbd>{index + 1}</Kbd>
                        </span>
                      ) : null}
                    </>
                  );
                  // The preview sits outside the button: it can hold links, and a click on a single-select option advances.
                  return (
                    <div key={`${activeQuestion.id}:${value}`}>
                      <button
                        type="button"
                        aria-pressed={selected}
                        disabled={disabled || isResponding}
                        onClick={(event) => {
                          if (event.detail > 1) return;
                          handleOptionSelection(activeQuestion.id, value);
                        }}
                        className={className}
                      >
                        {content}
                      </button>
                      {option.preview ? (
                        <ChatMarkdown
                          text={option.preview}
                          cwd={cwd}
                          threadRef={threadRef}
                          lineBreaks
                          className="ps-9 pe-2 pb-1.5 text-xs text-foreground/70 sm:ps-8"
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </ComposerBanner.Body>
        </ComposerBanner.Scroll>
      </CollapsiblePanel>
    </Collapsible>
  );
});

// Drawn with ui/radio-group's look instead of using its Radio: Radio only checks inside a
// RadioGroup, whose arrow keys select options and would trip the single-select auto-advance.
function OptionRadio({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex size-4.5 shrink-0 items-center justify-center rounded-full border border-foreground/55 bg-background not-dark:bg-clip-padding sm:size-4 dark:bg-input/32",
        checked ? "shadow-none" : "shadow-xs/5",
      )}
    >
      {checked ? (
        <span className="-inset-px absolute flex items-center justify-center rounded-full bg-primary before:size-2 before:rounded-full before:bg-primary-foreground sm:before:size-1.5" />
      ) : null}
    </span>
  );
}
