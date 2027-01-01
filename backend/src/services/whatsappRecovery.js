'use strict';
// Dedicated ParisPromax password-reset Verify service only.
function createRecovery({ env = process.env, store, request = global.fetch }) {
  const { TWILIO_ACCOUNT_SID: account, TWILIO_AUTH_TOKEN: token,
    PPM_WHATSAPP_VERIFY_SID: service } = env;
  const enabled = env.PPM_WHATSAPP_RECOVERY === 'true' && !!env.REDIS_URL &&
    /^AC[a-f0-9]{32}$/i.test(account) && /^VA[a-f0-9]{32}$/i.test(service) && !!token;
  const key = u => [u.id, u.authVersion, u.phone].join('/');
  async function call(action, data) {
    const response = await request('https://verify.twilio.com/v2/Services/' + service + '/' + action, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(9000),
      headers: { Authorization: 'Basic ' + Buffer.from(account + ':' + token).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(data),
    });
    if (!response.ok) return null;
    const result = await response.json();
    if (result.service_sid !== service || result.to !== data.To || result.channel !== 'whatsapp') return null;
    return result;
  }
  const within = async (ns, value, ms, max) => {
    const n = await store.incrementWindow('wa-reset-' + ns, value, ms);
    return Number.isInteger(n) && n > 0 && n <= max;
  };
  const eligible = u => !!u?.passwordHash && /^\+[1-9]\d{7,14}$/.test(u.phone);
  async function start(user) {
    if (!enabled || !eligible(user)) return false;
    if (!await within('minute', user.phone, 60000, 1) ||
        !await within('quarter', user.phone, 900000, 3) ||
        !await within('global', 'all', 3600000, 60)) return false;
    const result = await call('Verifications', { To: user.phone, Channel: 'whatsapp' });
    if (result?.status !== 'pending' || !/^VE[a-f0-9]{32}$/i.test(result.sid)) return false;
    return store.setFlag('wa-reset-active', key(user) + '/' + result.sid, 300000);
  }
  async function check(user, code) {
    if (!enabled || !eligible(user) || typeof code !== 'string' || !/^\d{6}$/.test(code)) return false;
    if (!await within('check', user.phone, 900000, 5)) return false;
    const result = await call('VerificationCheck', { To: user.phone, Code: code });
    if (result?.status !== 'approved' || !/^VE[a-f0-9]{32}$/i.test(result.sid)) return false;
    const id = key(user) + '/' + result.sid;
    if (!await store.readFlag('wa-reset-active', id)) return false;
    await store.clearKeys([['wa-reset-active', id]]);
    return true;
  }
  return { enabled, start, check };
}
module.exports = { createRecovery };
