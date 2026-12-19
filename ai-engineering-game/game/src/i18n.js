// UI text comes from i18n/en.json by key only. {name} placeholders are filled from `vars`.
let strings = {};
export const setStrings = (obj) => {
  strings = obj;
};
export const t = (key, vars = {}) => (strings[key] ?? key).replace(/\{(\w+)\}/g, (_, n) => String(vars[n] ?? ''));
