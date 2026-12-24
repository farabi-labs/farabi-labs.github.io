// Menu, background video and the pillar forms.
// Every page works without this file: it only adds to what is already there.
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/* ---------- Menu on small screens ---------- */
const top = document.querySelector('.top'), menu = document.querySelector('.menu');
const setMenu = open => {
  top.classList.toggle('open', open);
  menu.setAttribute('aria-expanded', open);
  menu.textContent = open ? 'Close' : 'Menu';
  document.body.style.overflow = open ? 'hidden' : '';
  document.querySelectorAll('main, footer').forEach(e => { e.inert = open; });
};
menu.addEventListener('click', () => setMenu(!top.classList.contains('open')));
addEventListener('keydown', e => {
  if (e.key === 'Escape' && top.classList.contains('open')) { setMenu(false); menu.focus(); }
});
matchMedia('(max-width: 58rem)').addEventListener('change', () => { if (top.classList.contains('open')) setMenu(false); });

/* ---------- Motion: one choice for the background video and the forms ---------- */
const hero = document.querySelector('.hero > video'), forms = [];
let moving = !calm.matches, heroSeen = true;

function playHero() {
  if (!hero) return;
  if (!moving || !heroSeen) return hero.pause();
  if (!hero.src) {
    if (document.readyState !== 'complete') return;            // the first picture and the page come first
    const view = matchMedia('(max-aspect-ratio: 1/1)').matches ? 'narrow' : 'wide';
    hero.src = `media/opening-${view}.mp4`;
  }
  hero.play().then(() => hero.classList.add('on'), e => {
    // The browser does not allow it to start by itself: show that everything is paused
    if (e.name === 'NotAllowedError' && moving && heroSeen) setMotion(false);
  });
}
function setMotion(on) {
  moving = on;
  document.documentElement.classList.toggle('still', !on);
  document.querySelectorAll('.motion').forEach(b => {
    b.setAttribute('aria-pressed', !on);
  });
  playHero();
  forms.forEach(f => f.move(on));
}
document.querySelectorAll('.motion').forEach(b => b.addEventListener('click', () => {
  setMotion(!moving);
  if (moving) loadForms();
}));
calm.addEventListener('change', () => setMotion(!calm.matches));
if (hero) {
  new IntersectionObserver(([e]) => { heroSeen = e.isIntersecting; playHero(); }).observe(hero);
  setMotion(moving);
  addEventListener('load', playHero);
}

/* ---------- Forms: started one after another behind the opening, drawn only while on screen ---------- */
let loading = false;
const pillars = document.querySelectorAll('.pillar');
async function loadForms() {
  if (loading || !pillars.length) return;
  loading = true;
  if (!window.WebGL2RenderingContext) return;   // the still pictures stay
  for (const pillar of pillars) {
    try {
      const { mount } = await import('./forms.js'), box = pillar.querySelector('.form');
      const form = await mount(pillar.querySelector('.stage'), box, box.dataset.form, { animate: moving });
      pillar.classList.add('live');
      forms.push(form);
      form.move(moving);
      new IntersectionObserver(([v]) => form.show(v.isIntersecting)).observe(pillar);
    } catch { return; /* The still pictures stay */ }
  }
}
// Starting WebGL can hold up the first picture, so it waits until the page is drawn and the opening runs
const later = () => setTimeout(() => { if (moving) loadForms(); }, 1200);
if (document.readyState === 'complete') later(); else addEventListener('load', later);
