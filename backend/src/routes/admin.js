const express = require('express');
const prisma = require('../db');
const { requireAdmin } = require('../auth');
const { ingestFromFile, ingestData } = require('../jobs/ingest');
const { scrapeProgramme } = require('../jobs/scrape');
const {
  buildPredictionSnapshot,
  preRacePredictionPicks,
} = require('../services/predictionSelection');
const { availableProviders } = require('../services/paymentProvider');
const { countriesForProviderIds } = require('../services/paymentCountries');
const { rateLimit } = require('../security');
const { raceRunnerCount } = require('../services/ecdOfficialSource');
const { ecdPodiumSize, getEcdProfile } = require('../../../shared/ecdRules');
const { getNationalGame } = require('../../../shared/nationalGameRules');
const { canonicalPayoutLabel } = require('../services/nationalOfficialSource');
const {
  mergeCompatibleArrival,
  serializableTransaction,
  uniqueRunnerNumbers,
} = require('../services/officialResultState');

const router = express.Router();
const PAYOUT_CONTEXTS = new Set(['ecd', 'national']);

function parsePayoutRows(value) {
  try {
    const rows = JSON.parse(value || '[]');
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function payoutScope(row) {
  return {
    // Historical untagged rows predate multi-country support and are Burkina
    // ECD rows throughout the existing report reader.
    country: String(row?.country || 'bf').trim().toLowerCase(),
    context: String(row?.context || 'ecd').trim().toLowerCase(),
  };
}

function manualNationalKind(row) {
  const explicit = String(row?.kind || '').trim().toLowerCase();
  if (['order', 'disorder', 'bonus', 'quarte-venant', 'tierce-venant', 'couple-venant', 'simple-venant'].includes(explicit)) {
    return explicit;
  }
  return canonicalPayoutLabel(row?.bet)?.kind || null;
}

function tagManualPayoutRows(rows, {
  country,
  context,
  reportDate = null,
  podium = null,
  arrival = [],
  gameLabel = null,
  operator = null,
} = {}) {
  const officialArrival = uniqueRunnerNumbers(arrival).slice(0, Number(podium) || 5);
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const tagged = {
      ...row,
      country,
      context,
      source: 'admin',
      reportStatus: 'manual',
      reportDate,
      podium: Number(podium) || null,
      arrivals: officialArrival.length ? [officialArrival] : [],
      operator: operator || null,
    };
    if (context !== 'national') return tagged;
    return {
      ...tagged,
      kind: manualNationalKind(row),
      numbers: officialArrival.join(' - '),
      gameLabel: gameLabel || null,
    };
  });
}

function mergeScopedPayoutRows(existingRows, replacementRows, scope) {
  const preserved = (Array.isArray(existingRows) ? existingRows : []).flatMap((row) => {
    const current = payoutScope(row);
    if (current.country === scope.country && current.context === scope.context) return [];
    return [{ ...row, country: current.country, context: current.context }];
  });
  return [...preserved, ...(Array.isArray(replacementRows) ? replacementRows : [])];
}

function resolvePayoutContext(value, { hasEcd = false, hasNational = false } = {}) {
  const requested = String(value || '').trim().toLowerCase();
  if (requested === 'ecd') return hasEcd ? requested : null;
  if (requested === 'national') return hasNational ? requested : null;
  if (requested) return null;
  if (hasEcd && !hasNational) return 'ecd';
  if (hasNational && !hasEcd) return 'national';
  return null;
}

function maximumRequiredArrival({
  hasEcd = false,
  runnerCount = 0,
  hasNational = false,
  nationalPodium = null,
} = {}) {
  const requirements = [];
  if (hasEcd) requirements.push(ecdPodiumSize(runnerCount));
  if (hasNational) {
    const podium = Number(nationalPodium);
    requirements.push(Number.isInteger(podium) && podium > 0 ? Math.min(5, podium) : 3);
  }
  return Math.max(1, ...(requirements.length ? requirements : [3]));
}

router.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 120 }), requireAdmin);

// POST /admin/api/ingest — load races from the bundled live_races.json into the
// DB and compute predictions. One-click population from the back-office (no
// shell needed). Live scraping stays a separate scheduled job.
router.post('/api/ingest', async (_req, res) => {
  try {
    const count = await ingestFromFile();
    res.json({ ok: true, count });
  } catch (e) {
    console.error('ingest endpoint error', e.message);
    res.status(500).json({ error: e.message });
  }
});

// POST /admin/api/scrape?date=YYYY-MM-DD — scrape geny LIVE then ingest.
router.post('/api/scrape', async (req, res) => {
  try {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '')
      ? req.query.date
      : new Date().toISOString().slice(0, 10);
    const payload = await scrapeProgramme(date, { maxReunions: 8, maxCourses: 4 });
    if (!payload.racetracks.length) {
      return res.status(502).json({ error: 'Aucune donnée récupérée (geny indisponible ou rate-limit).' });
    }
    // ingestData upserts races. Never delete the date first: a partial upstream
    // response or a failed ingest must not erase results and historical picks.
    const count = await ingestData(payload);
    // Auto-désignation de la course du jour par pays (sans écraser le manuel).
    const { autoAssignNationalPicks } = require('../jobs/ingest');
    const picks = await autoAssignNationalPicks(payload);
    res.json({ ok: true, date, hippodromes: payload.racetracks.length, count, autoPicks: picks.assigned });
  } catch (e) {
    console.error('scrape endpoint error', e.message);
    if (e.code === 'UPSTREAM_RATE_LIMIT') {
      const retryAfter = e.retryAfterSeconds || 60;
      res.set('Retry-After', String(retryAfter));
      return res.status(503).json({
        error: 'Geny limite temporairement les requêtes. Les courses existantes ont été conservées. Réessayez dans quelques minutes.',
        code: e.code,
        retryAfter,
      });
    }
    res.status(500).json({ error: e.message });
  }
});

// JSON API: all payments (most recent first), with user phone joined.
router.get('/api/payments', async (req, res) => {
  const status = req.query.status;
  const where = status ? { status } : {};
  const payments = await prisma.payment.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 500,
    include: { user: { select: { phone: true } } },
  });
  res.json({ payments });
});

router.get('/api/stats', async (req, res) => {
  try {
    const [total, success, pending, failed] = await Promise.all([
      prisma.payment.count(),
      prisma.payment.count({ where: { status: 'success' } }),
      prisma.payment.count({ where: { status: 'pending' } }),
      prisma.payment.count({ where: { status: 'failed' } }),
    ]);
    const revenueAgg = await prisma.payment.aggregate({
      where: { status: 'success' },
      _sum: { amount: true },
    });
    const users = await prisma.user.count();
    const activeSubs = await prisma.subscription.count({
      where: { status: 'active', currentPeriodEnd: { gt: new Date() } },
    });
    res.json({
      total,
      success,
      pending,
      failed,
      revenue: revenueAgg._sum.amount || 0,
      users,
      activeSubs,
    });
  } catch (e) {
    console.error('admin stats error', e);
    res.status(500).json({ error: 'Erreur lors du calcul des statistiques' });
  }
});

// Pending identity checks submitted from the mobile recovery form.
router.get('/api/recovery-requests', async (_req, res) => {
  const requests = await prisma.recoveryRequest.findMany({
    where: { status: 'pending' },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      user: {
        select: {
          firstName: true,
          lastName: true,
          birthDate: true,
          birthPlace: true,
          phone: true,
        },
      },
    },
  });
  res.json({ requests });
});

// POST /admin/api/results
// { externalId, country?, context?, winners: [4,7,1,...], payouts?: [...] }
// Records the official arrival and computes whether our #1 AI pick placed.
router.post('/api/results', express.json(), async (req, res) => {
  const { externalId } = req.body || {};
  let { winners } = req.body || {};
  const payoutsInput = req.body?.payouts;
  const country = String(req.body?.country || 'bf').trim().toLowerCase();
  const requestedContext = String(req.body?.context || '').trim().toLowerCase();
  if (!externalId || !Array.isArray(winners) || !winners.length) {
    return res.status(400).json({ error: 'externalId et winners[] requis' });
  }
  if (!getEcdProfile(country)) {
    return res.status(400).json({ error: 'country invalide' });
  }
  if (requestedContext && !PAYOUT_CONTEXTS.has(requestedContext)) {
    return res.status(400).json({ error: 'context doit être ecd ou national' });
  }
  // Sanitise the arrival: valid runner numbers (1-30), no duplicates, capped.
  winners = winners.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 30);
  winners = [...new Set(winners)].slice(0, 30);
  if (payoutsInput != null && !Array.isArray(payoutsInput)) {
    return res.status(400).json({ error: 'payouts doit être un tableau' });
  }
  const payoutRows = Array.isArray(payoutsInput)
    ? payoutsInput.slice(0, 100).map((row) => ({
        bet: String(row?.bet || '').trim().slice(0, 40),
        kind: String(row?.kind || '').trim().toLowerCase().slice(0, 30) || null,
        numbers: String(row?.numbers || '').trim().slice(0, 40),
        amount: Math.max(0, Math.round(Number(row?.amount) || 0)),
        winnerCount: row?.winnerCount == null || row?.winnerCount === ''
          ? null
          : Math.max(0, Math.round(Number(row.winnerCount) || 0)),
      })).filter((row) => row.bet)
    : null;
  const race = await prisma.race.findUnique({
    where: { externalId },
    include: { predictions: { orderBy: { createdAt: 'desc' }, take: 50 } },
  });
  if (!race) return res.status(404).json({ error: 'Course introuvable' });
  const [ecdPick, nationalPick] = await Promise.all([
    prisma.ecdPick.findFirst({
      where: { country, date: race.date, externalId: race.externalId },
      select: { id: true },
    }),
    prisma.nationalPick.findFirst({
      where: { country, date: race.date, externalId: race.externalId },
      select: { id: true, betType: true },
    }),
  ]);
  const runnerCount = raceRunnerCount(race);
  const nationalGame = nationalPick
    ? getNationalGame(country, race.date, { betType: nationalPick.betType })
    : null;
  const minimumArrival = maximumRequiredArrival({
    hasEcd: Boolean(ecdPick),
    runnerCount,
    hasNational: Boolean(nationalPick),
    nationalPodium: nationalGame?.podium,
  });
  if (winners.length < minimumArrival) {
    return res.status(400).json({
      error: `winners[] doit contenir au moins ${minimumArrival} numéros valides (1-30)`,
    });
  }
  const payoutContext = payoutsInput == null
    ? null
    : resolvePayoutContext(requestedContext, {
        hasEcd: Boolean(ecdPick),
        hasNational: Boolean(nationalPick),
      });
  if (payoutsInput != null && !payoutContext) {
    return res.status(400).json({
      error: requestedContext
        ? `context ${requestedContext} indisponible pour cette course et ce pays`
        : 'context requis pour rattacher les rapports (ecd ou national)',
    });
  }
  const picks = preRacePredictionPicks(race);
  const preparedSnapshot = picks.length
    ? JSON.stringify(buildPredictionSnapshot(picks, race, minimumArrival))
    : null;
  const payoutPodium = payoutContext === 'national'
    ? Number(nationalGame?.podium) || minimumArrival
    : payoutContext === 'ecd'
      ? ecdPodiumSize(runnerCount)
      : null;

  const { stampFinishPositions } = require('../jobs/results');
  const persisted = await serializableTransaction(prisma, async (tx) => {
    const current = await tx.result.findUnique({ where: { raceId: race.id } });
    let currentWinners = [];
    try { currentWinners = uniqueRunnerNumbers(JSON.parse(current?.winners || '[]')); }
    catch { currentWinners = []; }
    const arrivalState = mergeCompatibleArrival(currentWinners, winners);
    // A full manual arrival may correct an older full arrival. A shorter
    // contradictory prefix, however, can never erase known later positions.
    if (!arrivalState.compatible && winners.length < currentWinners.length) {
      return { conflict: true, currentWinners };
    }
    const mergedWinners = arrivalState.compatible ? arrivalState.arrival : winners;
    const taggedPayouts = payoutRows == null
      ? null
      : tagManualPayoutRows(payoutRows, {
          country,
          context: payoutContext,
          reportDate: race.date,
          podium: payoutPodium,
          arrival: mergedWinners,
          gameLabel: payoutContext === 'national' ? nationalGame?.label : null,
          operator: country === 'bf' ? 'LONAB' : null,
        });
    const mergedPayouts = taggedPayouts == null
      ? null
      : mergeScopedPayoutRows(
          parsePayoutRows(current?.payouts),
          taggedPayouts,
          { country, context: payoutContext }
        );
    const topPick = picks[0];
    const predicted = topPick
      ? mergedWinners.slice(0, minimumArrival).includes(Number(topPick.number))
      : false;
    const predictionSnapshot = current?.predictionSnapshot || preparedSnapshot;
    const savedResult = await tx.result.upsert({
      where: { raceId: race.id },
      update: {
        winners: JSON.stringify(mergedWinners),
        predictionSnapshot,
        predicted,
        ...(mergedPayouts ? { payouts: JSON.stringify(mergedPayouts) } : {}),
      },
      create: {
        raceId: race.id,
        winners: JSON.stringify(mergedWinners),
        predictionSnapshot,
        predicted,
        payouts: mergedPayouts ? JSON.stringify(mergedPayouts) : null,
      },
    });
    await stampFinishPositions(race.id, mergedWinners, tx);
    return { conflict: false, result: savedResult, predicted, winners: mergedWinners };
  });
  if (persisted.conflict) {
    return res.status(409).json({
      error: 'arrivee plus courte incompatible avec le resultat deja enregistre',
      currentWinners: persisted.currentWinners,
    });
  }
  res.json({
    ok: true,
    predicted: persisted.predicted,
    resultId: persisted.result.id,
    country,
    context: payoutContext,
    requiredArrival: minimumArrival,
    winners: persisted.winners,
  });
});

// POST /admin/api/non-partants  { externalId, nonPartants: [3,7] }
// Declare the scratched runners for a race so the ML daemon drops + renormalises
// them on its next 10-min cycle. Pass an empty array to clear.
router.post('/api/non-partants', express.json(), async (req, res) => {
  const { externalId, nonPartants } = req.body || {};
  if (!externalId || !Array.isArray(nonPartants)) {
    return res.status(400).json({ error: 'externalId et nonPartants[] requis' });
  }
  const nums = [
    ...new Set(
      nonPartants
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 30)
    ),
  ].slice(0, 30);
  try {
    await prisma.race.update({
      where: { externalId },
      data: { nonPartants: JSON.stringify(nums) },
    });
  } catch {
    return res.status(404).json({ error: 'Course introuvable' });
  }
  res.json({ ok: true, externalId, nonPartants: nums });
});

// --- Course PMU du jour par pays (Quarté LONAB, LONACI…) ---------------------
function pickCountryCatalog() {
  return countriesForProviderIds(availableProviders().map((provider) => provider.id));
}

// POST /admin/api/national-pick { country, externalId, date?, betType?, journalUrl? }
router.post('/api/national-pick', express.json(), async (req, res) => {
  const country = String(req.body.country || '').trim().toLowerCase();
  const externalId = String(req.body.externalId || '').trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.body.date || '')
    ? req.body.date
    : new Date().toISOString().slice(0, 10);
  const allowedCountries = pickCountryCatalog().map((item) => item.code);
  if (!allowedCountries.includes(country)) {
    return res.status(400).json({ error: `country invalide (${allowedCountries.join(', ')})` });
  }
  if (!externalId) return res.status(400).json({ error: 'externalId requis' });
  const race = await prisma.race.findUnique({ where: { externalId } });
  if (!race) return res.status(404).json({ error: 'Course introuvable' });

  const journalUrl = String(req.body.journalUrl || '').trim();
  if (journalUrl && !/^https?:\/\//.test(journalUrl)) {
    return res.status(400).json({ error: 'journalUrl doit être une URL http(s)' });
  }
  const data = {
    betType: String(req.body.betType || '').trim() || null,
    journalUrl: journalUrl || null,
    externalId,
  };
  const pick = await prisma.nationalPick.upsert({
    where: { date_country: { date, country } },
    update: data,
    create: { date, country, ...data },
  });
  res.json({ ok: true, pick });
});

// GET /admin/api/national-picks?date=YYYY-MM-DD
router.get('/api/national-picks', async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '')
    ? req.query.date
    : new Date().toISOString().slice(0, 10);
  const picks = await prisma.nationalPick.findMany({ where: { date } });
  res.json({ date, picks });
});

// POST /admin/api/ecd-picks
// { country, externalIds: [], date?, journalUrl? } — remplace le programme ECD
// du pays pour la journée afin d'éviter les doublons et sélections périmées.
router.post('/api/ecd-picks', express.json(), async (req, res) => {
  const country = String(req.body.country || '').trim().toLowerCase();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.body.date || '')
    ? req.body.date
    : new Date().toISOString().slice(0, 10);
  const allowedCountries = pickCountryCatalog().map((item) => item.code);
  if (!allowedCountries.includes(country)) {
    return res.status(400).json({ error: `country invalide (${allowedCountries.join(', ')})` });
  }
  const externalIds = [...new Set(
    (Array.isArray(req.body.externalIds) ? req.body.externalIds : [])
      .map((value) => String(value || '').trim())
      .filter(Boolean)
  )].slice(0, 20);
  if (!externalIds.length) {
    return res.status(400).json({ error: 'Sélectionnez au moins une course ECD' });
  }
  const journalUrl = String(req.body.journalUrl || '').trim();
  if (journalUrl && !/^https?:\/\//.test(journalUrl)) {
    return res.status(400).json({ error: 'journalUrl doit être une URL http(s)' });
  }

  const races = await prisma.race.findMany({
    where: { externalId: { in: externalIds }, date },
    select: { externalId: true },
  });
  const valid = new Set(races.map((race) => race.externalId));
  const cleanIds = externalIds.filter((externalId) => valid.has(externalId));
  if (!cleanIds.length) {
    return res.status(400).json({ error: 'Aucune course ECD valide pour cette date' });
  }

  await prisma.$transaction([
    prisma.ecdPick.deleteMany({ where: { date, country } }),
    ...cleanIds.map((externalId, priority) => prisma.ecdPick.create({
      data: {
        date,
        country,
        externalId,
        priority,
        journalUrl: journalUrl || null,
      },
    })),
  ]);
  res.json({ ok: true, date, country, count: cleanIds.length });
});

// GET /admin/api/ecd-picks?date=YYYY-MM-DD
router.get('/api/ecd-picks', async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '')
    ? req.query.date
    : new Date().toISOString().slice(0, 10);
  const picks = await prisma.ecdPick.findMany({
    where: { date },
    orderBy: [{ country: 'asc' }, { priority: 'asc' }],
  });
  res.json({ date, picks });
});

// POST /admin/api/reset-password  { phone, newPassword, requestId? }
// Support client après demande envoyée à ftevolut@gmail.com. Vérifiez toujours
// l'identité (ex. référence d'un paiement) avant de réinitialiser. L'ancien
// code de récupération est également remplacé afin de fermer toute session de
// récupération potentiellement compromise.
router.post('/api/reset-password', express.json(), async (req, res) => {
  const { genRecoveryCode, hashPassword, hashRecoveryCode } = require('../security');
  const phone = String(req.body.phone || '').replace(/[^\d+]/g, '');
  const newPassword = req.body.newPassword;
  const requestId = String(req.body.requestId || '').trim();
  if (!phone || typeof newPassword !== 'string' || newPassword.length < 12) {
    return res.status(400).json({ error: 'phone et newPassword (12 car. min) requis' });
  }
  const recoveryCode = genRecoveryCode();
  try {
    await prisma.user.update({
      where: { phone },
      data: {
        passwordHash: hashPassword(newPassword),
        recoveryCodeHash: hashRecoveryCode(recoveryCode),
        authVersion: { increment: 1 },
      },
    });
  } catch {
    return res.status(404).json({ error: 'Utilisateur introuvable' });
  }
  if (requestId) {
    await prisma.recoveryRequest.updateMany({
      where: { id: requestId, phone, status: 'pending' },
      data: { status: 'resolved', resolvedAt: new Date() },
    });
  }
  res.json({ ok: true, phone, recoveryCode });
});

// POST /admin/api/backfill-runners — reconstruit les Runner des courses passées
// terminées (données historiques) pour alimenter le jeu d'entraînement LTR.
router.post('/api/backfill-runners', async (_req, res) => {
  try {
    const { backfillRunners } = require('../jobs/ingest');
    const r = await backfillRunners();
    res.json({ ok: true, ...r });
  } catch (e) {
    console.error('backfill error', e);
    res.status(500).json({ error: e.message });
  }
});

// HTML dashboard.
router.get('/', async (_req, res) => {
  res
    .set('Cache-Control', 'no-store')
    .type('html')
    .send(DASHBOARD_HTML.replace('{{CSP_NONCE}}', res.locals.cspNonce || ''));
});

const PICK_COUNTRY_OPTIONS = pickCountryCatalog()
  .map((country) => `<option value="${country.code}">${country.flag} ${country.name}</option>`)
  .join('');
const PICK_FLAGS = Object.fromEntries(
  pickCountryCatalog().map((country) => [country.code, country.flag])
);

const DASHBOARD_HTML = `<!doctype html>
<html lang="fr"><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>ParisPromax — Back-office</title>
<style>
  :root{--bg:#0f172a;--surface:#111c33;--border:#1e293b;--text:#f8fafc;--muted:#94a3b8;--accent:#10b981;--gold:#fbbf24;--danger:#ef4444}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--text);font-family:system-ui,Segoe UI,Arial,sans-serif}
  header{background:#064e3b;padding:16px 24px;display:flex;align-items:center;justify-content:space-between}
  header h1{font-size:18px;margin:0}
  .wrap{padding:24px;max-width:1100px;margin:0 auto}
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:24px}
  .card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px}
  .card .label{color:var(--muted);font-size:12px;text-transform:uppercase}
  .card .value{font-size:24px;font-weight:800;margin-top:6px}
  .accent{color:var(--accent)} .gold{color:var(--gold)} .danger{color:var(--danger)}
  table{width:100%;border-collapse:collapse;background:var(--surface);border-radius:12px;overflow:hidden}
  th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--border);font-size:13px}
  th{color:var(--muted);text-transform:uppercase;font-size:11px}
  .badge{padding:3px 8px;border-radius:999px;font-size:11px;font-weight:700}
  .s-success{background:rgba(16,185,129,.15);color:var(--accent)}
  .s-pending{background:rgba(251,191,36,.15);color:var(--gold)}
  .s-failed{background:rgba(239,68,68,.15);color:var(--danger)}
  .filters{margin-bottom:12px}
  .muted{color:var(--muted);font-size:13px;margin-left:8px}
  button,select,input{background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:8px 12px}
  button{cursor:pointer}
</style><link rel="stylesheet" href="/relief.css?v=20270101-4"></head>
<body class="pp-admin">
<header><a href="/"><img src="/assets/logo-emblem-128.png" width="44" height="44" alt="">PARISPRO<i>MAX</i></a><h1>Administration</h1><span id="now" style="color:#9fe3c8"></span></header>
<div class="wrap">
  <div class="cards" id="stats"></div>
  <div class="filters">
    <label>Filtrer : </label>
    <select id="statusFilter">
      <option value="">Tous</option>
      <option value="success">Réussis</option>
      <option value="pending">En attente</option>
      <option value="failed">Échoués</option>
    </select>
    <button id="refreshBtn">↻ Rafraîchir</button>
    <button id="scrapeBtn" style="background:#10b981;color:#06251c;font-weight:800">🏇 Scraper les courses du jour</button>
    <button id="ingestBtn">⬇ Charger la démo</button>
    <span id="ingestMsg" class="muted"></span>
  </div>
  <div class="card" style="margin-bottom:24px">
    <div class="label">🔐 Réinitialisation assistée</div>
    <p class="muted" style="margin-left:0">
      Vérifiez une référence de paiement avant toute action. Ne demandez jamais le PIN Mobile Money.
    </p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <input id="supportPhone" autocomplete="off" placeholder="Téléphone, ex. +22670000000" style="width:230px"/>
      <input id="supportPassword" type="password" autocomplete="new-password" placeholder="Mot de passe temporaire (12 car. min.)" style="width:280px"/>
      <input id="supportRequestId" type="hidden"/>
      <button id="resetSupportBtn" style="background:#10b981;color:#06251c;font-weight:800">Réinitialiser</button>
    </div>
    <div id="supportMsg" class="muted" style="margin:10px 0 0"></div>
    <div id="recoveryRequests" style="margin-top:14px"></div>
  </div>
  <div class="card" style="margin-bottom:24px">
    <div class="label">🏇 Course PMU du jour par pays (Quarté LONAB, LONACI…)</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center">
      <select id="npCountry">
        ${PICK_COUNTRY_OPTIONS}
      </select>
      <select id="npRace" style="max-width:340px"><option>Chargement des courses…</option></select>
      <input id="npBet" placeholder="Pari (ex. Quarté)" style="background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:8px 12px;width:130px"/>
      <input id="npJournal" placeholder="URL du journal (PDF)" style="background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:8px 12px;width:260px"/>
      <button id="savePickBtn" style="background:#10b981;color:#06251c;font-weight:800">💾 Enregistrer</button>
    </div>
    <div id="npList" class="muted" style="margin-top:10px"></div>
  </div>
  <div class="card" style="margin-bottom:24px">
    <div class="label">📺 Programme ECD par pays</div>
    <p class="muted" style="margin-left:0">Sélectionnez plusieurs courses avec Ctrl/Cmd. La course nationale est automatiquement exclue.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:flex-start">
      <select id="ecdCountry">
        ${PICK_COUNTRY_OPTIONS}
      </select>
      <select id="ecdRaces" multiple size="7" style="width:min(100%,520px)"><option>Chargement des courses…</option></select>
      <div style="display:grid;gap:8px">
        <input id="ecdJournal" placeholder="URL du journal ECD (optionnel)" style="width:260px"/>
        <button id="saveEcdBtn" style="background:#10b981;color:#06251c;font-weight:800">💾 Enregistrer les ECD</button>
      </div>
    </div>
    <div id="ecdList" class="muted" style="margin-top:10px"></div>
  </div>
  <div class="pp-scroll"><table>
    <thead><tr><th>Date</th><th>Téléphone</th><th>Transaction</th><th>Montant</th><th>Méthode</th><th>Statut</th></tr></thead>
    <tbody id="rows"><tr><td colspan="6">Chargement…</td></tr></tbody>
  </table></div>
</div>
<script nonce="{{CSP_NONCE}}">
  document.getElementById('now').textContent = new Date().toLocaleString('fr-FR');
  function fmt(n){return Number(n).toLocaleString('fr-FR')}
  function esc(v){return String(v == null ? '' : v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
  async function fetchJson(url, options = {}){
    const controller = new AbortController();
    const {timeoutMs = 15000, ...fetchOptions} = options;
    const timeout = setTimeout(()=>controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {...fetchOptions, signal: controller.signal});
      const data = await response.json().catch(()=>({}));
      if (!response.ok) throw new Error(data.error || ('Erreur HTTP '+response.status));
      return data;
    } catch (error) {
      if (error.name === 'AbortError') {
        throw new Error('Le serveur met trop de temps à répondre. Réessayez.');
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
  let recoveryRequestById = {};
  let loadInFlight = false;
  async function load(){
    if (loadInFlight) return;
    loadInFlight = true;
    const s = document.getElementById('statusFilter').value;
    try {
      const [statsResult, payResult] = await Promise.allSettled([
        fetchJson('/admin/api/stats'),
        fetchJson('/admin/api/payments'+(s?('?status='+encodeURIComponent(s)):''))
      ]);
      if (statsResult.status === 'fulfilled') {
        const stats = statsResult.value;
        document.getElementById('stats').innerHTML = [
          ['Revenu (XOF)', fmt(stats.revenue), 'accent'],
          ['Paiements réussis', stats.success, 'accent'],
          ['En attente', stats.pending, 'gold'],
          ['Échoués', stats.failed, 'danger'],
          ['Abonnés actifs', stats.activeSubs, ''],
          ['Utilisateurs', stats.users, ''],
        ].map(([l,v,c])=>'<div class="card"><div class="label">'+l+'</div><div class="value '+c+'">'+v+'</div></div>').join('');
      } else {
        document.getElementById('stats').innerHTML = '<div class="card danger">Statistiques indisponibles : '+esc(statsResult.reason.message)+'</div>';
      }
      if (payResult.status === 'fulfilled') {
        const pay = payResult.value;
        document.getElementById('rows').innerHTML = (pay.payments||[]).map(p=>
          '<tr><td>'+esc(new Date(p.createdAt).toLocaleString('fr-FR'))+'</td>'+
          '<td>'+esc(p.user?p.user.phone:'—')+'</td>'+
          '<td><code>'+esc(p.transactionId)+'</code></td>'+
          '<td>'+esc(fmt(p.amount))+' '+esc(p.currency)+'</td>'+
          '<td>'+esc(p.method||'—')+'</td>'+
          '<td><span class="badge s-'+esc(p.status)+'">'+esc(p.status)+'</span></td></tr>'
        ).join('') || '<tr><td colspan="6">Aucun paiement</td></tr>';
      } else {
        document.getElementById('rows').innerHTML = '<tr><td colspan="6" class="danger">Paiements indisponibles : '+esc(payResult.reason.message)+'</td></tr>';
      }
    } finally {
      loadInFlight = false;
    }
  }
  async function ingest(){
    const msg = document.getElementById('ingestMsg');
    msg.textContent = '⏳ Ingestion démo…';
    try {
      const d = await fetchJson('/admin/api/ingest', { method: 'POST', timeoutMs: 120000 });
      msg.textContent = d.ok ? ('✅ '+d.count+' courses (démo) ingérées') : ('❌ '+(d.error||'erreur'));
    } catch(e){ msg.textContent = '❌ '+e.message; }
    load();
  }
  async function scrape(){
    const msg = document.getElementById('ingestMsg');
    const btn = document.getElementById('scrapeBtn');
    if (btn.disabled) return;
    btn.disabled = true;
    msg.textContent = '⏳ Scraping des vraies courses du jour… (peut prendre 1-2 min)';
    try {
      const d = await fetchJson('/admin/api/scrape', { method: 'POST', timeoutMs: 120000 });
      msg.textContent = d.ok ? ('✅ '+d.count+' vraies courses ('+d.hippodromes+' hippodromes) le '+d.date) : ('❌ '+(d.error||'erreur'));
    } catch(e){ msg.textContent = '❌ '+e.message; }
    finally { btn.disabled = false; }
    load();
  }
  async function resetSupportPassword(){
    const msg = document.getElementById('supportMsg');
    const phone = document.getElementById('supportPhone').value.trim();
    const newPassword = document.getElementById('supportPassword').value;
    const requestId = document.getElementById('supportRequestId').value;
    if (!phone || newPassword.length < 12) {
      msg.textContent = '❌ Numéro et mot de passe temporaire de 12 caractères minimum requis.';
      return;
    }
    if (!confirm('Identité vérifiée par référence de paiement pour '+phone+' ?')) return;
    msg.textContent = '⏳ Réinitialisation…';
    try {
      const d = await fetchJson('/admin/api/reset-password', {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({phone, newPassword, requestId}),
      });
      if (!d.ok) throw new Error(d.error || 'Erreur');
      msg.textContent = '✅ Compte réinitialisé. Nouveau code de récupération : '+d.recoveryCode+' — transmettez-le séparément et demandez au client de le conserver.';
      document.getElementById('supportPassword').value = '';
      document.getElementById('supportRequestId').value = '';
      loadRecoveryRequests();
    } catch(e) {
      msg.textContent = '❌ '+e.message;
    }
  }
  function selectRecoveryRequest(id){
    const item = recoveryRequestById[id];
    if (!item) return;
    document.getElementById('supportPhone').value = item.phone;
    document.getElementById('supportRequestId').value = item.id;
    document.getElementById('supportMsg').textContent = 'Demande sélectionnée : '+item.id+'. Vérifiez les informations avant de continuer.';
  }
  async function loadRecoveryRequests(){
    try {
      const data = await fetchJson('/admin/api/recovery-requests');
      const items = data.requests || [];
      recoveryRequestById = Object.fromEntries(items.map(item=>[item.id,item]));
      document.getElementById('recoveryRequests').innerHTML = items.length ? items.map(item=>{
        const stored = item.user || {};
        return '<div style="border-top:1px solid var(--border);padding:10px 0">'+
          '<strong>'+esc(item.phone)+'</strong> · '+esc(new Date(item.createdAt).toLocaleString('fr-FR'))+
          (item.emailSent?' · ✉️ notifié':' · en attente')+'<br/>'+
          '<span class="muted" style="margin:0">Déclaré : '+esc(item.claimedFirstName)+' '+esc(item.claimedLastName)+
          ', '+esc(item.claimedBirthDate)+', '+esc(item.claimedBirthPlace)+' · Paiement : '+esc(item.paymentReference||'non fourni')+'</span><br/>'+
          '<span class="muted" style="margin:0">Compte : '+esc(stored.firstName||'—')+' '+esc(stored.lastName||'—')+
          ', '+esc(stored.birthDate||'—')+', '+esc(stored.birthPlace||'—')+'</span> '+
          '<button class="recovery-select" data-recovery-id="'+esc(item.id)+'">Traiter</button></div>';
      }).join('') : '<span class="muted" style="margin:0">Aucune demande en attente.</span>';
    } catch(e) {
      document.getElementById('recoveryRequests').textContent = 'Impossible de charger les demandes.';
    }
  }
  const FLAGS = ${JSON.stringify(PICK_FLAGS)};
  async function loadPicks(){
    const sel = document.getElementById('npRace');
    const ecdSel = document.getElementById('ecdRaces');
    try {
      const [racesResult, picksResult, ecdResult] = await Promise.allSettled([
        fetchJson('/races'),
        fetchJson('/admin/api/national-picks'),
        fetchJson('/admin/api/ecd-picks')
      ]);
      if (racesResult.status === 'rejected') throw racesResult.reason;
      const d = racesResult.value;
      sel.innerHTML = '';
      ecdSel.innerHTML = '';
      (d.racetracks||[]).forEach(t=>(t.races||[]).forEach(r=>{
        const label = t.name+' '+(r.number||'')+' — '+r.name+(r.time?(' ('+r.time+')'):'');
        const nationalOption = document.createElement('option');
        nationalOption.value = r.id;
        nationalOption.textContent = label;
        sel.appendChild(nationalOption);
        const ecdOption = document.createElement('option');
        ecdOption.value = r.id;
        ecdOption.textContent = label;
        ecdSel.appendChild(ecdOption);
      }));
      if (!sel.options.length) {
        sel.innerHTML = '<option value="">Aucune course disponible</option>';
        ecdSel.innerHTML = '<option value="">Aucune course disponible</option>';
      }
      if (picksResult.status === 'rejected') throw picksResult.reason;
      const p = picksResult.value;
      document.getElementById('npList').innerHTML = (p.picks||[]).length
        ? p.picks.map(x=>esc(FLAGS[x.country]||x.country)+' '+esc(x.country.toUpperCase())+' → <code>'+esc(x.externalId)+'</code> '+esc(x.betType||'')+(x.journalUrl?' · <a href="'+esc(x.journalUrl)+'" target="_blank" rel="noopener" style="color:#10b981">journal</a>':'')).join('  ·  ')
        : 'Aucune course désignée pour aujourd\\'hui.';
      if (ecdResult.status === 'rejected') throw ecdResult.reason;
      const e = ecdResult.value;
      const byCountry = {};
      (e.picks||[]).forEach(x=>{
        if (!byCountry[x.country]) byCountry[x.country]=[];
        byCountry[x.country].push(x.externalId);
      });
      document.getElementById('ecdList').innerHTML = Object.keys(byCountry).length
        ? Object.entries(byCountry).map(([country, ids])=>esc(FLAGS[country]||country)+' '+esc(country.toUpperCase())+' → '+ids.map(id=>'<code>'+esc(id)+'</code>').join(', ')).join(' · ')
        : 'Aucun programme ECD validé : la sélection automatique sera utilisée.';
    } catch(e) {
      sel.innerHTML = '<option value="">Chargement impossible</option>';
      ecdSel.innerHTML = '<option value="">Chargement impossible</option>';
      document.getElementById('npList').textContent = e.message;
      document.getElementById('ecdList').textContent = e.message;
    }
  }
  async function savePick(){
    const body = {
      country: document.getElementById('npCountry').value,
      externalId: document.getElementById('npRace').value,
      betType: document.getElementById('npBet').value,
      journalUrl: document.getElementById('npJournal').value,
    };
    try {
      const d = await fetchJson('/admin/api/national-pick', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      alert(d.ok ? '✅ Course du jour enregistrée' : ('❌ '+(d.error||'erreur')));
      loadPicks();
    } catch(e) {
      alert('❌ '+e.message);
    }
  }
  async function saveEcd(){
    const select = document.getElementById('ecdRaces');
    const externalIds = Array.from(select.selectedOptions).map(option=>option.value).filter(Boolean);
    const body = {
      country: document.getElementById('ecdCountry').value,
      externalIds,
      journalUrl: document.getElementById('ecdJournal').value,
    };
    try {
      const d = await fetchJson('/admin/api/ecd-picks', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      alert(d.ok ? ('✅ '+d.count+' courses ECD enregistrées') : ('❌ '+(d.error||'erreur')));
      loadPicks();
    } catch(e) {
      alert('❌ '+e.message);
    }
  }
  document.getElementById('statusFilter').addEventListener('change', load);
  document.getElementById('refreshBtn').addEventListener('click', load);
  document.getElementById('scrapeBtn').addEventListener('click', scrape);
  document.getElementById('ingestBtn').addEventListener('click', ingest);
  document.getElementById('resetSupportBtn').addEventListener('click', resetSupportPassword);
  document.getElementById('savePickBtn').addEventListener('click', savePick);
  document.getElementById('saveEcdBtn').addEventListener('click', saveEcd);
  document.getElementById('recoveryRequests').addEventListener('click', event=>{
    const button = event.target.closest('.recovery-select');
    if (button) selectRecoveryRequest(button.dataset.recoveryId);
  });
  load();
  loadPicks();
  loadRecoveryRequests();
  setInterval(load, 15000);
  setInterval(loadRecoveryRequests, 30000);
</script>
</body></html>`;

router._test = {
  parsePayoutRows,
  payoutScope,
  manualNationalKind,
  tagManualPayoutRows,
  mergeScopedPayoutRows,
  resolvePayoutContext,
  maximumRequiredArrival,
};

module.exports = router;
