// Tiny element builder: h('div.cls#id', {attr: value, onclick}, ...children). Strings become text nodes.
export function h(spec, props, ...kids) {
  const [, tag = 'div', rest = ''] = /^([a-z0-9]*)(.*)$/i.exec(spec);
  const el = document.createElement(tag || 'div');
  for (const m of rest.matchAll(/([.#])([\w-]+)/g)) {
    if (m[1] === '.') el.classList.add(m[2]);
    else el.id = m[2];
  }
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((c) => c != null && c !== false));
  return el;
}

export const html = (spec, props, markup) => {
  const el = h(spec, props);
  el.innerHTML = markup; // book text built at data time from escaped source; never user input
  return el;
};
