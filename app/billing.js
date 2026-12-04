/*
 * Coatwright plans: everything is free for painters except Coatwright Pro (commercial blueprint takeoff),
 * which has a 14-day free trial the painter starts themselves, then a Stripe subscription.
 * Payments run on Stripe (Managed Payments). After checkout, Stripe tells our database (supabase/functions/stripe-webhook)
 * and the app reads the account's subscription. The decision logic is pure so it can be tested in Node.
 */
(function (global) {
  'use strict';

  // ---- Settings the owner changes when payments go live ------------------------------
  var BILLING = {
    // Off until Stripe is set up. While off, the app is fully usable and nobody is charged.
    enabled: true,
    // 'YYYY-MM-DD' when billing was switched on. A Pro trial never counts from before this day.
    startDate: '2026-11-15',
    // Free Pro trial length. It starts when the painter taps "Start my free Pro trial", not at sign-up.
    trialDays: 14,
    // How long a paid subscription keeps working offline before it must be re-checked online.
    graceDays: 7,
    // Coatwright Pro prices. Canadian painters pay in CAD, everyone else in USD.
    prices: { CAD: { monthly: 59, annual: 590 }, USD: { monthly: 45, annual: 450 } },
    // Stripe Payment Links for Pro, one per currency (BILLING_SETUP.md). Empty = "Available soon" in the app.
    // If one link already offers both currencies, put the same link in both places.
    checkout: {
      CAD: { monthly: 'https://buy.stripe.com/bJe28s5Gf3tmbtPfTl63K02', annual: 'https://buy.stripe.com/cNi5kE3y77JCeG17mP63K03' },
      USD: { monthly: 'https://buy.stripe.com/cNi14ogkTd3W55rgXp63K04', annual: 'https://buy.stripe.com/aFacN64CbbZSdBX9uX63K05' }
    },
    // Stripe customer portal login link (Settings → Billing → Customer portal), where people manage or cancel.
    portal: 'https://billing.stripe.com/p/login/5kQfZic4D4xqapLfTl63K00'
  };

  var DAY = 864e5;

  function dateTs(iso) {
    if (!iso) return 0;
    var t = new Date(iso + 'T00:00:00').getTime();
    return isFinite(t) ? t : 0;
  }

  /** Whole local calendar days between two moments (independent of DST and time zone). */
  function dayIndex(ts) {
    var d = new Date(ts);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
  }

  /**
   * Coatwright Pro (commercial blueprint takeoff) for this painter right now. Everything else is free:
   * canCreate is always true, and `pro` says whether the blueprint takeoff can be used.
   *   open    – billing switched off: everything works, Pro included
   *   free    – free plan, Pro trial not started yet (trialAvailable)
   *   trial   – Pro trial running
   *   active  – paid Pro subscription (or complimentary access) confirmed recently
   *   recheck – paid, but not confirmed online for longer than the grace period
   *   expired – Pro trial or subscription over: the free plan keeps working
   */
  var LIVE = { active: 1, trialing: 1, past_due: 1 };

  /** Pick the subscription that matters from the account's rows (newest live one, else newest). */
  function subFromRows(rows, now) {
    rows = (rows || []).filter(Boolean);
    if (!rows.length) return null;
    var live = rows.filter(function (r) { return LIVE[r.status]; });
    var r = (live.length ? live : rows).slice().sort(function (a, b) {
      return (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0);
    })[0];
    return {
      status: r.status || '',
      plan: r.plan || '',
      periodEnd: Date.parse(r.current_period_end) || 0,
      cancelAtEnd: !!r.cancel_at_period_end,
      founderNumber: r.founder_number || null,
      checkedAt: now || Date.now()
    };
  }

  /** When the Pro trial ends (0 = not started): trialDays calendar days after it started, same clock time. */
  function trialEnds(settings, cfg) {
    cfg = cfg || BILLING;
    var started = Number(settings && settings.proTrialStart) || 0;
    if (!started) return 0;
    var d = new Date(Math.max(started, dateTs(cfg.startDate)));
    d.setDate(d.getDate() + (Number(cfg.trialDays) || 14));
    return d.getTime();
  }

  function accessState(settings, now, cfg) {
    cfg = cfg || BILLING;
    now = now || Date.now();
    if (!cfg.enabled) return { mode: 'open', canCreate: true, pro: true };
    var sub = settings && settings.sub;
    var grace = (Number(cfg.graceDays) || 7) * DAY;
    var comp = settings && settings.comp;
    if (comp && now - (Number(comp.checkedAt) || 0) <= 4 * grace) {
      return { mode: 'active', canCreate: true, pro: true, plan: 'comp', comp: comp.note || 'Complimentary', renews: 0, cancelAtEnd: false, founderNumber: null, pastDue: false };
    }
    if (sub && LIVE[sub.status] && (!sub.periodEnd || now <= sub.periodEnd + grace)) {
      var info = { plan: sub.plan || 'monthly', renews: sub.periodEnd || 0, cancelAtEnd: !!sub.cancelAtEnd,
        founderNumber: sub.founderNumber || null, pastDue: sub.status === 'past_due' };
      var fresh = now - (Number(sub.checkedAt) || 0) <= grace;
      return Object.assign({ mode: fresh ? 'active' : 'recheck', canCreate: true, pro: fresh }, info);
    }
    var end = trialEnds(settings, cfg);
    if (!end) return { mode: 'free', canCreate: true, pro: false, trialAvailable: true, lapsed: !!(sub && sub.status) };
    if (now < end) return { mode: 'trial', canCreate: true, pro: true, daysLeft: Math.max(1, dayIndex(end) - dayIndex(now)), ends: end };
    return { mode: 'expired', canCreate: true, pro: false, ended: end, lapsed: !!(sub && sub.status) };
  }

  /** Which currency a painter pays Pro in: CAD for Canadian dollars, otherwise USD. */
  function payCurrency(currency) { return currency === 'CAD' ? 'CAD' : 'USD'; }

  /** Pro prices for a painter's currency: { currency, monthly, annual }. */
  function prices(cfg, currency) {
    cfg = cfg || BILLING;
    var c = payCurrency(currency), p = (cfg.prices && cfg.prices[c]) || {};
    return { currency: c, monthly: p.monthly, annual: p.annual };
  }

  function addParams(url, params) {
    var q = Object.keys(params).filter(function (k) { return params[k]; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
    return q ? url + (url.indexOf('?') === -1 ? '?' : '&') + q : url;
  }

  /** Pro checkout link for a plan ('monthly' | 'annual') in the painter's currency, tied to the signed-in account. '' when not set up. */
  function checkoutUrl(cfg, plan, account, currency) {
    cfg = cfg || BILLING;
    var links = (cfg.checkout && cfg.checkout[payCurrency(currency)]) || {};
    var base = links[plan === 'annual' ? 'annual' : 'monthly'];
    if (!base || !account || !account.id) return '';
    return addParams(base, { client_reference_id: account.id, prefilled_email: account.email || '' });
  }

  /** Where a subscriber manages or cancels (email filled in). */
  function portalUrl(cfg, email) {
    cfg = cfg || BILLING;
    return cfg.portal ? addParams(cfg.portal, { prefilled_email: email || '' }) : '';
  }

  function planName(plan) {
    return plan === 'comp' ? 'Complimentary' : plan === 'founder' ? 'Founding member' : plan === 'annual' ? 'Pro yearly' : 'Pro monthly';
  }

  /** What Pro costs each renewal in the painter's currency, e.g. { amount: 59, unit: '/mo', currency: 'CAD' }. */
  function planPrice(cfg, plan, currency) {
    var p = prices(cfg, currency);
    return plan === 'annual' ? { amount: p.annual, unit: '/yr', currency: p.currency } : { amount: p.monthly, unit: '/mo', currency: p.currency };
  }

  /**
   * Trial reminder to show now: 7, 3 or 1 (days left), or 0 for none.
   * `lastShown` is the last reminder the user saw, so each one appears once and a skipped one isn't repeated.
   */
  function trialReminder(state, lastShown) {
    if (!state || state.mode !== 'trial') return 0;
    var d = state.daysLeft, stage = d <= 1 ? 1 : d <= 3 ? 3 : d <= 7 ? 7 : 0;
    var last = Number(lastShown) || 0;
    return stage && (!last || stage < last) ? stage : 0;
  }

  /** Annual price per month and savings versus paying monthly, for the pricing cards. */
  function annualDeal(cfg, currency) {
    var p = prices(cfg, currency), m = p.monthly, a = p.annual;
    return { perMonth: Math.round(a / 12 * 100) / 100, savePct: Math.round((1 - a / (m * 12)) * 100) };
  }

  var api = { BILLING: BILLING, trialEnds: trialEnds, accessState: accessState, subFromRows: subFromRows, checkoutUrl: checkoutUrl,
    portalUrl: portalUrl, planName: planName, planPrice: planPrice, trialReminder: trialReminder, annualDeal: annualDeal,
    payCurrency: payCurrency, prices: prices };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Billing = api;
})(typeof window !== 'undefined' ? window : this);
