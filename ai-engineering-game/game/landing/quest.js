const CHAT = '<svg viewBox="0 0 12 12"><path d="M6 1.3C3.2 1.3 1.2 3.1 1.2 5.4c0 1.2.6 2.3 1.6 3l-.4 2 2.1-1.1c.5.1 1 .2 1.5.2 2.8 0 4.8-1.8 4.8-4.1S8.8 1.3 6 1.3z" fill="#fff"/></svg>';
// [angle, arc, y, height, kind, extra]
const panels = [[-18.1,33.5,-34.3,84.2,'card',['ic-g','Models','Train a classifier.','h']],
  [-4.9,29.2,102,74.5,'card',['ic-p','Math','Follow the gradient.']],
  [47.3,38.9,43.6,74.1,'card',['ic-o','Vision','Classify an image.']],
  [-41.5,29.6,86.4,89.7,'tile','network'],[44.3,29,157.6,75.6,'tile','vectors'],
  [-103.8,24,-30,92,'card',['ic-b','Data','Split the data.']],[112.6,20.8,-22,90,'drk'],[-105.2,21,90.9,73,'tile','vision'],
  [-127.3,16,72.5,78,'tile','agents'],[115.5,25,120,70,'card',['ic-k','Loss','Measure error.']],[150,22,-30,92,'card',['ic-t','AI','Test a model.']],
  [178,26,70,84,'tile','sound'],[-150,22,-25,100,'glass'],[-175,18,150,50,'tile','loss']];


const stage = document.querySelector('.oh');
const spin = stage.querySelector('.spin');
new ResizeObserver(([entry]) => {
  const width = entry.contentRect.width;
  stage.style.setProperty('--oh-s', width / 1440);
  stage.style.setProperty('--scene', Math.min(width / 805, .8));
}).observe(stage);

for (const link of document.querySelectorAll('.oh a[href^="#"], .quest-example-link')) {
  link.addEventListener('click', event => {
    event.preventDefault();
    document.querySelector(link.hash).showModal();
  });
}

const rad = Math.PI / 180;
const radius = 339;
function child(parent, classes, styles, tag = 'div') {
  const el = document.createElement(tag);
  el.className = classes;
  Object.assign(el.style, styles);
  parent.append(el);
  return el;
}

// Each narrow vertical strip is tangent to the same tilted cylinder.
const faces = panels.map(([angle, arc, y, height, kind, content]) => {
  const panel = child(spin, 'pnl');
  const count = Math.ceil(arc / 3.4);
  const step = arc / count;
  const width = radius * arc * rad;
  const slice = width / count;
  const chord = 2 * radius * Math.sin(step * rad / 2) + 1.2;
  const depth = radius * Math.cos(step * rad / 2);
  for (let i = 0; i < count; i++) {
    const a = angle - arc / 2 + step * (i + .5);
    const strip = child(panel, 'st', {
      width: chord + 'px', height: height + 'px', left: -chord / 2 + 'px',
      top: y - height / 2 + 'px', transform: 'rotateY(' + a + 'deg) translateZ(' + depth + 'px)'
    });
    const surface = kind === 'card' ? (content[3] ? 'glass feature' : 'glass')
      : kind === 'tile' ? 'tile ' + content : kind;
    const face = child(strip, 'pn ' + surface, {
      width: width + 'px', height: height + 'px', left: (-i * slice - (chord - slice) / 2) + 'px'
    });
    if (kind === 'card') {
      const box = child(face, 'ct');
      child(box, content[0], {}, 'i').innerHTML = CHAT;
      child(box, '', {}, 'b').textContent = content[1];
      child(box, '', {}, 'small').textContent = content[2];
    }
  }
  return { panel, angle };
});

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let frame;
let start;
function turn(now) {
  const rotation = (now - start) * 360 / 46000;
  spin.style.transform = 'rotateY(' + rotation + 'deg)';
  for (const { panel, angle } of faces) {
    panel.classList.toggle('bk', Math.cos((angle + rotation) * rad) < .02);
  }
  if (!stage.classList.contains('still')) frame = requestAnimationFrame(turn);
}
function motion() {
  cancelAnimationFrame(frame);
  stage.classList.toggle('still', reduced.matches || new URLSearchParams(location.search).has('still'));
  start = performance.now();
  turn(start);
}
reduced.addEventListener('change', motion);
motion();
