/** Small interaction state machine behind the optional Socratic mode. */

export type SocraticPhase = 'ask' | 'attempt' | 'close';

export interface SocraticState {
  phase: SocraticPhase;
  rounds: number;
}

export const SOCRATIC_START: SocraticState = { phase: 'ask', rounds: 0 };

const EXPLICIT_EXPLAIN = /(直接告诉我|直接讲|讲清楚|展开讲|完整解释|给我答案|别反问)/;
const CLOSING_MARK = /(收束|完整讲|总结一下|结论|回答完毕|到此为止)/;
const ASK_MARK = /[?？]/;

/** Phase instruction injected into the model context for the current turn. */
export function socraticInstruction(state: SocraticState): string {
  switch (state.phase) {
    case 'ask':
      return '[研读状态机] 阶段 ASK：这一轮只围绕用户选中的原文提出一个反问，不要直接给出答案、结论清单或长解释。';
    case 'attempt':
      return '[研读状态机] 阶段 ATTEMPT：先针对用户刚才的尝试指出最关键的一处缺口，再提出一个更深的追问；用户没有明确要求时不要展开完整答案。';
    case 'close':
      return '[研读状态机] 阶段 CLOSE：可以给出完整讲解并收束，然后明确说明本问题到此结束。';
  }
}

/** Called on a prompt carrying a source selection. */
export function socraticOnPrompt(
  previous: SocraticState | undefined,
  question: string,
): { state: SocraticState; instruction: string } {
  let state: SocraticState;
  if (!previous || previous.phase === 'close') state = { ...SOCRATIC_START };
  else state = { ...previous };
  if (EXPLICIT_EXPLAIN.test(question)) state = { ...state, phase: 'close' };
  return { state, instruction: socraticInstruction(state) };
}

/** Called after the assistant's Stop event with its full answer text. */
export function socraticAdvance(state: SocraticState, answer: string): SocraticState {
  if (state.phase === 'ask') {
    return ASK_MARK.test(answer) ? { phase: 'attempt', rounds: state.rounds + 1 } : state;
  }
  if (state.phase === 'attempt') {
    const rounds = state.rounds + 1;
    if (rounds >= 3 || CLOSING_MARK.test(answer)) return { phase: 'close', rounds };
    return { phase: 'attempt', rounds };
  }
  return state;
}
