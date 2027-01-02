import { useMemo, useState } from "react";
import { useTranslation } from "../../../i18n/LanguageContext";
import { inline } from "./inline";
import { parseQuiz, type QuizQuestion } from "./parseQuiz";

function Question({ q, n }: { q: QuizQuestion; n: number }) {
  const { m } = useTranslation();
  const [picked, setPicked] = useState<number | null>(null);
  const done = picked !== null;
  return (
    <li>
      <p className="ix-quiz-question">
        <b aria-hidden="true">{n}</b>
        <span>{inline(q.question)}</span>
      </p>
      <div className="ix-quiz-options">
        {q.options.map((option, i) => (
          <button
            key={i}
            type="button"
            onClick={() => setPicked(i)}
            aria-pressed={picked === i}
            data-state={
              !done
                ? undefined
                : option.correct
                  ? "right"
                  : picked === i
                    ? "wrong"
                    : "other"
            }
          >
            {inline(option.text)}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {done && (
          <p className="ix-quiz-why">
            <strong>
              {q.options[picked].correct
                ? m.blog.quiz.right
                : m.blog.quiz.wrong}
            </strong>{" "}
            {inline(q.why)}
          </p>
        )}
      </div>
    </li>
  );
}

/** A few questions to check yourself. Nothing is scored or stored. */
export default function Quiz({
  source,
  title,
}: {
  source: string;
  title?: string;
}) {
  const { m } = useTranslation();
  const questions = useMemo(() => parseQuiz(source), [source]);
  return (
    <section className="ix-quiz" aria-label={title ?? m.blog.quiz.title}>
      <p className="ix-eyebrow">{title ?? m.blog.quiz.title}</p>
      <ol>
        {questions.map((q, i) => (
          <Question key={i} q={q} n={i + 1} />
        ))}
      </ol>
    </section>
  );
}
