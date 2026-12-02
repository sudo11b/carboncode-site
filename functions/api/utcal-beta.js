// POST /api/utcal-beta: the tester sign-up form on /utcal/beta.html.
//
// Google Play has no API for adding single email addresses to a closed test,
// so testers add themselves by joining a Google Group that is set as a tester
// group on the "Closed testing - Alpha" track. This function only records the
// sign-up: it emails Tomas who signed up (Reply-To the tester), and emails the
// tester the three links they need, so they can finish on their phone.
//
// Environment (Pages → Settings → Variables and Secrets):
//   RESEND_API_KEY  secret, sending access for carboncode.app (required to send)
//   BETA_TO         optional, defaults to tomas@carboncode.app
//   BETA_FROM       optional, defaults to "UTCal Beta <beta@carboncode.app>"
//   EMAIL_MODE      "log" prints the emails instead of sending them (local preview)
//
// The page's script asks for JSON. A browser without JavaScript posts the form
// directly and gets redirected back to /utcal/beta.html#signed-up or #signup-error.

export const GROUP_URL = 'https://groups.google.com/g/utcal-android-beta';
export const OPT_IN_URL = 'https://play.google.com/apps/testing/com.carboncode.utcal';
export const STORE_URL = 'https://play.google.com/store/apps/details?id=com.carboncode.utcal';

const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;

export async function onRequestPost({ request, env }) {
    const wantsJson = (request.headers.get('Accept') || '').includes('application/json');
    if (Number(request.headers.get('Content-Length') || 0) > 16_000) return reply(wantsJson, 413, { error: 'too_large' });

    let form;
    try {
        form = await request.formData();
    } catch {
        return reply(wantsJson, 400, { error: 'bad_request' });
    }
    const get = (key, max) => String(form.get(key) ?? '').trim().slice(0, max);

    // Hidden field people never see. Bots fill it; act as if it worked.
    if (get('company_website', 200)) return reply(wantsJson, 200, { ok: true });

    const s = {
        name: oneLine(get('name', 120)),
        email: get('email', 200),
        work: oneLine(get('work', 200)),
        phone: oneLine(get('phone', 80)),
    };

    const fields = [];
    if (!s.name) fields.push('name');
    if (!EMAIL_RE.test(s.email)) fields.push('email');
    if (fields.length) return reply(wantsJson, 422, { error: 'invalid', fields });

    const from = env.BETA_FROM || 'UTCal Beta <beta@carboncode.app>';
    const toTomas = {
        from,
        to: [env.BETA_TO || 'tomas@carboncode.app'],
        reply_to: s.email,
        subject: `UTCal Android beta sign-up: ${s.name}`.slice(0, 200),
        text: tomasBody(s),
    };
    // Fixed wording with nothing the visitor typed in it, so the form can't be
    // used to send someone else a message.
    const toTester = {
        from,
        to: [s.email],
        reply_to: 'support.utcal@carboncode.app',
        subject: 'Your UTCal Android beta links',
        text: testerBody(),
    };

    if (env.EMAIL_MODE === 'log') {
        for (const e of [toTomas, toTester]) console.log(`[utcal-beta] would send:\n${JSON.stringify({ ...e, text: undefined }, null, 2)}\n\n${e.text}`);
        return reply(wantsJson, 200, { ok: true });
    }
    // Without a Resend key the sign-up still succeeds: the tester's next steps
    // are on the page, and joining the Google Group is the real record (its
    // member list). The sign-up is logged so it shows in the Pages function logs.
    if (!env.RESEND_API_KEY) {
        console.warn(`[utcal-beta] RESEND_API_KEY not set, not emailing. Sign-up: ${s.name} <${s.email}> work="${s.work}" phone="${s.phone}"`);
        return reply(wantsJson, 200, { ok: true, emailed: false });
    }

    // Tomas's copy is the record of the sign-up, so it has to go through. The
    // tester's copy is a convenience; the page shows the same links.
    if (!(await send(env, toTomas))) return reply(wantsJson, 502, { error: 'send_failed' });
    await send(env, toTester);
    return reply(wantsJson, 200, { ok: true });
}

async function send(env, email) {
    try {
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(email),
        });
        if (!res.ok) {
            console.error('[utcal-beta] Resend refused', res.status, (await res.text()).slice(0, 300));
            return false;
        }
        return true;
    } catch (err) {
        console.error('[utcal-beta] Resend unreachable', err);
        return false;
    }
}

function reply(wantsJson, status, data) {
    if (wantsJson) {
        return new Response(JSON.stringify(data), {
            status,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
    }
    const anchor = status === 200 ? 'signed-up' : 'signup-error';
    return new Response(null, { status: 303, headers: { Location: `/utcal/beta.html#${anchor}` } });
}

function oneLine(s) {
    return s.replace(/\s+/g, ' ');
}

function tomasBody(s) {
    const sent = new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' });
    return [
        `Name     ${s.name}`,
        `Email    ${s.email}`,
        `Work     ${s.work || '-'}`,
        `Phone    ${s.phone || '-'}`,
        '',
        'They were shown the three steps (join the group, become a tester, install).',
        'Check who has joined: https://groups.google.com/g/utcal-android-beta/members',
        '',
        `Sent from carboncode.app/utcal/beta on ${sent} (Central). Reply to answer them directly.`,
    ].join('\n');
}

function testerBody() {
    return [
        'Thanks for helping test UTCal on Android.',
        '',
        'Do these three steps on your Android phone, signed in to the same Google account you signed up with:',
        '',
        `1. Join the tester group: ${GROUP_URL}`,
        '   (tap "Join group")',
        '',
        `2. Become a tester: ${OPT_IN_URL}`,
        '   (tap "Become a tester". If it says you are not eligible yet, wait a few minutes after step 1 and try again.)',
        '',
        `3. Install UTCal from Google Play: ${STORE_URL}`,
        '',
        'Please keep the app installed for at least 14 days. Google needs that before UTCal can go public.',
        '',
        'Found a bug or have an idea? Reply to this email or write to support.utcal@carboncode.app.',
        '',
        'Tomas, CarbonCode',
    ].join('\n');
}
