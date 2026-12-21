import { describe, expect, it } from "vitest";
import { cases } from "./cases.js";
import { resolveCases } from "./dataset.js";

describe("eval cases", () => {
  it("has unique ids", () => {
    expect(new Set(cases.map((item) => item.id)).size).toBe(cases.length);
  });

  it("spreads expected ratings across the scale and covers both question types", () => {
    const expected = new Set(cases.map((item) => item.expected));
    const types = new Set(cases.map((item) => item.src.type));
    expect([...expected].sort()).toEqual([1, 2, 3, 4, 5]);
    expect([...types].sort()).toEqual(["practice", "theory"]);
  });

  it("resolves every case against the shipped chapters", () => {
    const resolved = resolveCases(cases);

    expect(resolved).toHaveLength(cases.length);
    for (const entry of resolved) {
      expect(entry.request.question.length).toBeGreaterThan(0);
      expect(entry.request.referenceAnswer.length).toBeGreaterThan(0);

      const prompt = JSON.parse(entry.request.llmPrompt) as {
        item_type: string;
        question: string;
        user_answer: string;
        reference_answer_example?: string;
      };
      expect(prompt.item_type).toBe(entry.type);
      expect(prompt.question).toBe(entry.request.question);
      expect(prompt.user_answer).toBe(entry.request.userResponse);
      // Only theory prompts show the tutor a reference answer.
      expect(prompt.reference_answer_example).toBe(
        entry.type === "theory" ? entry.request.referenceAnswer : undefined,
      );
    }
  });

  it("submits the stored answer only for the cases that carry no answer of their own", () => {
    const resolved = resolveCases(cases);
    for (const [index, entry] of resolved.entries()) {
      const item = cases[index];
      const isReference = item.answer === undefined && item.answerFile === undefined;
      if (isReference) {
        expect(entry.expected).toBe(5);
      }
      expect(entry.request.userResponse === entry.request.referenceAnswer).toBe(isReference);
    }
  });

  it("loads the answer files of the cases that reference one", () => {
    const fileCases = cases.filter((item) => item.answerFile !== undefined);
    expect(fileCases.length).toBeGreaterThan(0);

    for (const entry of resolveCases(fileCases)) {
      expect(entry.request.userResponse.length).toBeGreaterThan(1000);
      expect(entry.request.userResponse).not.toBe(entry.request.referenceAnswer);
    }
  });

  it("rejects a case pointing at a missing answer file", () => {
    expect(() =>
      resolveCases([
        {
          id: "bogus",
          src: { chapter: "tenth_chapter", type: "practice", index: 6 },
          expected: 3,
          answerFile: "nothing-here.md",
          note: "missing file",
        },
      ]),
    ).toThrow(/missing answer file nothing-here\.md/);
  });

  it("rejects a case that sets both an inline answer and a file", () => {
    expect(() =>
      resolveCases([
        {
          id: "bogus",
          src: { chapter: "tenth_chapter", type: "practice", index: 6 },
          expected: 3,
          answer: "inline",
          answerFile: "raft-complete.md",
          note: "both",
        },
      ]),
    ).toThrow(/sets both answer and answerFile/);
  });

  it("rejects a case pointing outside the chapter data", () => {
    expect(() =>
      resolveCases([
        {
          id: "bogus",
          src: { chapter: "sixth_chapter", type: "theory", index: 999 },
          expected: 5,
          note: "missing",
        },
      ]),
    ).toThrow(/missing theory\[999\]/);
  });
});
