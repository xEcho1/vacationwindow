import { h, field, form, guard, dialog, toast } from './ui.js';
import { t, lang, setLang } from './i18n.js';
import { api } from './api.js';
import { stateSelect, addPasskey, passwordForm } from './setup.js';

const app = () => document.getElementById('app');
const frame = (again, ...kids) => app().replaceChildren(h('main.gate', h('div.pane', { 'aria-hidden': 'true' }, Array.from({ length: 12 }, () => h('i'))), h('div.gbox',
  h('div.langs', ['de', 'en'].map((l) => h('button.quiet.slim', { type: 'button', 'aria-pressed': String(l === lang), onclick: () => { setLang(l); try { localStorage.setItem('uf-lang', l); } catch { /* optional */ } again(); } }, l === 'de' ? 'Deutsch' : 'English'))), kids)));

export async function signInView(done) {
  const pub = await api('GET', '/public');
  // The sign-in cookie and passkeys need https, so an http address moves there by itself.
  if (pub.https && location.protocol === 'http:') { location.replace(location.href.replace(/^http:/, 'https:')); return; }
  document.title = pub.title;
  const draw = () => {
    const email = h('input', { type: 'email', autocomplete: 'username', value: '' }), pw = h('input', { type: 'password', autocomplete: 'current-password' });
    const passkey = guard(async () => {
      const optionsJSON = await api('POST', '/auth/passkey/options');
      let r;
      try { r = await globalThis.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON }); } catch { throw Object.assign(new Error(), { code: 'passkey_cancel' }); }
      await api('POST', '/auth/passkey', r); done();
    });
    frame(draw, h('h1', pub.title),
      h('button.main.wide', { type: 'button', onclick: passkey }, t('withPasskey')), h('p.or', t('or')),
      form([field(t('email'), email), field(t('password'), pw)], t('withPassword'), async () => { await api('POST', '/auth/password', { email: email.value, password: pw.value }); done(); },
        pub.smtp && h('button.quiet', { type: 'button', onclick: guard(async () => { await api('POST', '/auth/link', { email: email.value }); toast(t('linkSent', { e: email.value })); }) }, t('mailLink'))),
      pub.requests && h('button.quiet.wide', { type: 'button', onclick: request }, t('askAccess')));
  };
  const request = () => dialog(t('askT'), (close) => {
    const name = h('input', { type: 'text', autocomplete: 'name', maxlength: 60 }), email = h('input', { type: 'email', autocomplete: 'email' }), msg = h('textarea', { rows: 2, maxlength: 300 }), trap = h('input.trap', { type: 'text', name: 'website', tabindex: -1, autocomplete: 'off', 'aria-hidden': 'true' });
    return form([field(t('name'), name), field(t('email'), email), field(t('message'), msg), trap], t('sendReq'), async () => { await api('POST', '/auth/request', { name: name.value, email: email.value, message: msg.value, website: trap.value, lang }); close(); toast(t('reqSent')); });
  }, 'small');
  draw();
}

/** Opened from an email. Nothing is used up until the button is pressed. */
export async function tokenView(token, done) {
  let i;
  try { i = await api('POST', '/token/peek', { token }); } catch (e) {
    const draw = () => frame(draw, h('h1', t('signIn')), h('p.err', t('e.' + e.code)), h('div.acts', h('button.main', { type: 'button', onclick: done }, t('signIn'))));
    return draw();
  }
  setLang(i.lang); document.title = i.title;
  if (i.kind === 'login') {
    const draw = () => frame(draw, h('h1', i.title), h('button.main.wide', { type: 'button', onclick: guard(async () => { await api('POST', '/token/accept', { token }); done(); }) }, t('confirmLogin', { e: i.email })));
    return draw();
  }
  const secure = () => frame(secure, h('h1', t('secure')), h('p', t('secureH')),
    h('button.main.wide', { type: 'button', onclick: guard(async () => { await addPasskey(); toast(t('passkeyOk')); done(); }) }, t('addPasskey')), h('p.dim', t('passkeysH')), h('p.or', t('or')),
    passwordForm(done), i.smtp !== false && h('button.quiet.wide', { type: 'button', onclick: done }, t('later')));
  const draw = () => {
    const name = h('input', { type: 'text', maxlength: 60, value: i.name || '', autocomplete: 'name' }), st = stateSelect(i.state);
    frame(draw, h('h1', t('welcome', { t: i.title })), h('p', t('welcomeH')), i.household && h('p', t(i.householdAsk ? 'hhJoinAsk' : 'hhJoinNew', { t: i.household })), form([field(t('name'), name), field(t('state'), st, t('stateH'))], t('join'), async () => { await api('POST', '/token/accept', { token, name: name.value, state: st.value, lang }); history.replaceState(null, '', '/'); secure(); }));
  };
  return draw();
}
