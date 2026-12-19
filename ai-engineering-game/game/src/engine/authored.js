// Chapter 2 rule IDs are bare K numbers (K1 to K47). Later chapters prefix theirs (C1-K06, C3-K02 ...).
// A case citing prefixed rules comes from that chapter's answer-keyed pool, so engines that generate
// Chapter 2 draws use the authored cases for it instead.
export const authoredRules = (c) => Array.isArray(c?.rules) && c.rules.some((id) => !/^K\d+$/.test(id));

export function authoredDraw(pool, previous, random) {
  const authored = pool.filter(authoredRules);
  const alternatives = authored.filter(({ id }) => id !== previous?.id);
  const choices = alternatives.length ? alternatives : authored;
  return choices.length ? choices[Math.floor(random() * choices.length)] : undefined;
}
