export const MIN_ANSWER_LENGTH = 40;
export const answerLength = (text) => [...String(text ?? '').trim()].length;
