import nodemailer from 'nodemailer';
import { cfg } from './config.js';
import { settings } from './db.js';

const s = cfg.smtp;
const transport = s && nodemailer.createTransport({
  host: s.host, port: s.port, secure: s.secure, requireTLS: !s.secure && s.requireTLS,
  auth: s.user ? { user: s.user, pass: s.pass } : undefined,
  connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
});
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const line = (t) => String(t).replace(/[\r\n]+/g, ' ').trim();

async function send(to, subject, paragraphs, button) {
  if (!transport) return false;
  const text = paragraphs.join('\n\n') + (button ? `\n\n${button.label}:\n${button.url}` : '') + '\n';
  const html = `<!doctype html><html><body style="margin:0;padding:24px;font:16px/1.5 Arial,sans-serif;color:#10262c">
<div style="max-width:520px">${paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}
${button ? `<p style="margin:28px 0"><a href="${esc(button.url)}" style="background:#0a5563;color:#fff;padding:13px 22px;border-radius:6px;text-decoration:none;font-weight:bold">${esc(button.label)}</a></p>
<p style="font-size:13px;color:#4c6067">${esc(button.url)}</p>` : ''}</div></body></html>`;
  await transport.sendMail({ from: { name: line(settings().title), address: s.from.replace(/^.*<|>.*$/g, '') }, to, subject: line(subject), text, html });
  return true;
}

export const sendInvite = (i, url, by, group) => (i.lang === 'en'
  ? send(i.email, `Your invitation to ${group || settings().title}`, [
    `Hello ${i.name},`,
    `${by ? by + ' invites you' : 'You are invited'} to plan vacations together${group ? ` in the group "${group}"` : ''} on "${settings().title}". You can add your own dates and see when everyone is free.`,
    'The link is personal and works once. It is valid for 14 days.'], { label: 'Accept invitation', url })
  : send(i.email, `Deine Einladung zu ${group || settings().title}`, [
    `Hallo ${i.name},`,
    `${by ? by + ' lädt dich ein' : 'du bist eingeladen'}, ${group ? `in der Gruppe „${group}“ ` : ''}bei „${settings().title}“ gemeinsam Urlaube zu planen. Du kannst dort deine Termine eintragen und siehst, wann alle frei sind.`,
    'Der Link ist persönlich und funktioniert einmal. Er ist 14 Tage gültig.'], { label: 'Einladung annehmen', url }));

/** For people who already have an account. */
export const sendAdded = (u, group, by, url) => (u.lang === 'en'
  ? send(u.email, `${by} invites you to "${group}"`, [`${by} would like to plan a trip with you in the group "${group}".`, 'Once you join, the others in the group see when you are busy.'], { label: 'View invitation', url })
  : send(u.email, `${by} lädt dich in „${group}“ ein`, [`${by} möchte mit dir in der Gruppe „${group}“ eine Reise planen.`, 'Wenn du beitrittst, sehen die anderen in der Gruppe, wann du belegt bist.'], { label: 'Einladung ansehen', url }));

export const sendHouseholdInvite = (u, name, by, url) => (u.lang === 'en'
  ? send(u.email, `${by} invites you to the household "${name}"`, [`${by} would like you to join the household "${name}".`, 'People in a household can edit each other\'s dates and see what they are, except for dates kept to the people on them.'], { label: 'View invitation', url })
  : send(u.email, `${by} lädt dich in den Haushalt „${name}“ ein`, [`${by} möchte dich in den Haushalt „${name}“ aufnehmen.`, 'Im selben Haushalt könnt ihr gegenseitig Termine bearbeiten und seht, worum es geht. Ausgenommen sind Termine, die nur für die Eingetragenen sichtbar sind.'], { label: 'Einladung ansehen', url }));
export const sendHouseholdRequest = (u, name, who, email, url) => (u.lang === 'en'
  ? send(u.email, `${who} would like to join the household "${name}"`, [`${who} (${email}) asks to join the household "${name}". Only accept people you know: members can edit each other's dates and see what they are.`], { label: 'Review request', url })
  : send(u.email, `${who} möchte in den Haushalt „${name}“`, [`${who} (${email}) möchte in den Haushalt „${name}“ aufgenommen werden. Nimm nur Personen an, die du kennst: Mitglieder können gegenseitig Termine bearbeiten und sehen, worum es geht.`], { label: 'Anfrage ansehen', url }));

export const sendLogin = (u, url) => (u.lang === 'en'
  ? send(u.email, `Sign in to ${settings().title}`, ['Use this link to sign in on this device. It works once and is valid for 20 minutes.', 'If you did not ask for it, you can ignore this email.'], { label: 'Sign in', url })
  : send(u.email, `Anmelden bei ${settings().title}`, ['Mit diesem Link meldest du dich auf diesem Gerät an. Er funktioniert einmal und ist 20 Minuten gültig.', 'Falls du ihn nicht angefordert hast, kannst du diese E-Mail ignorieren.'], { label: 'Anmelden', url }));

export const sendRequestNotice = (u, r, url) => (u.lang === 'en'
  ? send(u.email, `${r.name} asks for access`, [`${r.name} (${r.email}) would like to join "${settings().title}".`, r.message && `Message: ${r.message}`].filter(Boolean), { label: 'Review request', url })
  : send(u.email, `${r.name} bittet um Zugang`, [`${r.name} (${r.email}) möchte bei „${settings().title}“ mitmachen.`, r.message && `Nachricht: ${r.message}`].filter(Boolean), { label: 'Anfrage ansehen', url }));

export const sendTest = (u) => (u.lang === 'en'
  ? send(u.email, `Test email from ${settings().title}`, ['Email delivery works.'])
  : send(u.email, `Testmail von ${settings().title}`, ['Der E-Mail-Versand funktioniert.']));
