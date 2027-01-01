const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

test("l'accueil présente le programme, le carrousel et la formule de la maquette", () => {
  const front = html.slice(html.indexOf('<div id="front">'), html.indexOf('<div id="rubriques"'));
  assert.match(front, /id="front-open">Voir la course/);
  assert.match(front, /href="#courses-du-jour">Programme ↓/);
  assert.match(front, /aria-label="Course précédente"/);
  assert.match(front, /aria-label="Course suivante"/);
  for (const view of ['all','national','ecd','history']) assert.ok(front.includes('data-view="'+view+'"'));
  assert.match(front, /href="#abonnements">Découvrir la formule/);
  assert.doesNotMatch(front, /data-open-auth="register"|Courses fictives|Prix de la Concorde/);
});

test('connexion et inscription accessibles sur mobile et ordinateur', () => {
  const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  assert.match(header, /data-open-auth="login">Connexion/);
  assert.match(header, /href="#abonnements">Voir les offres/);
  assert.match(html, /<footer>[\s\S]*data-open-auth="register">Créer un compte/);
  assert.match(html, /<dialog id="auth-dialog"[\s\S]*data-auth-tab="register">Créer un compte/);
});
