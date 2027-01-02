/** Parser for ```quiz blocks. Grammar and examples: docs/BLOG.md. */
export interface QuizQuestion {
  question: string;
  options: { text: string; correct: boolean }[];
  why: string;
}

export function parseQuiz(source: string): QuizQuestion[] {
  const questions = source
    .split(/\n\s*\n/)
    .filter((chunk) => chunk.trim())
    .map((chunk) => {
      const out: QuizQuestion = { question: "", options: [], why: "" };
      for (const raw of chunk.split("\n")) {
        const line = raw.trim();
        if (!line) continue;
        const rest = line.slice(1).trim();
        if (line.startsWith("+ ")) {
          out.options.push({ text: rest, correct: true });
        } else if (line.startsWith("- ")) {
          out.options.push({ text: rest, correct: false });
        } else if (line.startsWith("> ")) {
          out.why = `${out.why} ${rest}`.trim();
        } else {
          out.question = `${out.question} ${line}`.trim();
        }
      }
      return out;
    });

  for (const q of questions) {
    const right = q.options.filter((o) => o.correct).length;
    if (!q.question || q.options.length < 2 || right !== 1 || !q.why) {
      throw new Error(
        `quiz: "${q.question}" needs a question, two or more options, exactly one "+" and a ">" explanation`
      );
    }
  }
  if (questions.length === 0) throw new Error("quiz: no questions");
  return questions;
}
