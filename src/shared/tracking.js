// "Clean tracking links": removes well-known tracking parameters (utm_source, fbclid, gclid, ...) from the
// address of a page you open, before the page loads. Chrome's own rule engine does it; no page script runs.
//
// What it can and cannot do, on purpose:
//  - It only REMOVES named query parameters. The rule format used here (redirect.transform.queryTransform
//    .removeParams) cannot change the host, the path or add anything, so it cannot send you to another site.
//  - Top-level page loads only (main_frame), and only GET requests, so a form you submit is never touched.
//  - It needs website access, because Chrome only runs redirect rules for sites the extension may access.
//    That permission is OPTIONAL: it is asked for only when you switch this protection on.
//  - A paused site is left alone (the pause rule has a higher priority).
// This file is pure (no chrome.* calls) so it can be tested in Node.

export const TRACKING_RULESET_ID = 'tracking_rules';
export const TRACKING_ORIGINS = Object.freeze(['http://*/*', 'https://*/*']);
export const TRACKING_RULE_PRIORITY = 1;
export const MAX_TRACKING_RULES = 200;
export const MAX_TRACKING_PARAMS = 60;

// Parameters that exist only to follow you around. Not on the list: anything a site might use to work
// (ref, id, token, state, code, q, page, lang, si, t ...).
export const TRACKING_PARAMS = Object.freeze([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'utm_name',
  'fbclid', 'gclid', 'gbraid', 'wbraid', 'dclid', 'srsltid', 'msclkid', 'yclid', 'twclid', 'ttclid',
  'igshid', 'mc_eid', 'mc_cid', '_hsenc', '_hsmi', 'mkt_tok', 'vero_id', 'oly_enc_id', 'oly_anon_id'
]);

const NAME_RE = /^[A-Za-z0-9_]{1,40}$/;
const FILTER_RE = /^([?&])([A-Za-z0-9_]{1,40})=$/;

/**
 * One rule per parameter and per separator ("?utm_source=" and "&utm_source="). Matching the separator
 * keeps a parameter-looking piece of a path or a fragment from matching. Every rule removes the whole
 * list in one go, so a link with several tracking parameters is cleaned in a single step.
 */
export function buildTrackingRules(params = TRACKING_PARAMS) {
  const rules = [];
  for (const separator of ['?', '&']) {
    for (const name of params) {
      rules.push({
        id: rules.length + 1,
        priority: TRACKING_RULE_PRIORITY,
        action: { type: 'redirect', redirect: { transform: { queryTransform: { removeParams: [...params] } } } },
        condition: { urlFilter: `${separator}${name}=`, resourceTypes: ['main_frame'], requestMethods: ['get'] }
      });
    }
  }
  return rules;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const onlyKeys = (obj, keys) => Object.keys(obj).every((k) => keys.includes(k)) && keys.every((k) => k in obj);

/**
 * Strict check of the tracking rule file. The general rule validator refuses "redirect" completely;
 * this one allows exactly one shape of redirect and nothing else. Returns a list of problems.
 */
export function validateTrackingRules(rules) {
  if (!Array.isArray(rules)) return ['Rules must be an array'];
  const errors = [];
  if (rules.length > MAX_TRACKING_RULES) errors.push(`Too many rules (max ${MAX_TRACKING_RULES})`);
  const ids = new Set();
  rules.slice(0, MAX_TRACKING_RULES).forEach((rule, i) => {
    const at = `rule[${i}]`;
    if (!isObj(rule) || !onlyKeys(rule, ['id', 'priority', 'action', 'condition'])) return errors.push(`${at}: unexpected shape`);
    if (!Number.isInteger(rule.id) || rule.id < 1 || ids.has(rule.id)) errors.push(`${at}: bad or duplicate id`);
    ids.add(rule.id);
    if (rule.priority !== TRACKING_RULE_PRIORITY) errors.push(`${at}: priority must be ${TRACKING_RULE_PRIORITY}`);

    const { action, condition } = rule;
    const transform = isObj(action) && isObj(action.redirect) ? action.redirect.transform : null;
    const query = isObj(transform) ? transform.queryTransform : null;
    const shapeOk = isObj(action) && onlyKeys(action, ['type', 'redirect']) && action.type === 'redirect' &&
      onlyKeys(action.redirect, ['transform']) && onlyKeys(transform, ['queryTransform']) && isObj(query) &&
      onlyKeys(query, ['removeParams']);
    if (!shapeOk) return errors.push(`${at}: the only allowed action is "remove these query parameters"`);

    const names = query.removeParams;
    if (!Array.isArray(names) || names.length === 0 || names.length > MAX_TRACKING_PARAMS ||
        !names.every((n) => typeof n === 'string' && NAME_RE.test(n))) {
      errors.push(`${at}: removeParams must be a short list of plain parameter names`);
    }

    if (!isObj(condition) || !onlyKeys(condition, ['urlFilter', 'resourceTypes', 'requestMethods'])) {
      return errors.push(`${at}: condition must be exactly urlFilter, resourceTypes and requestMethods`);
    }
    if (JSON.stringify(condition.resourceTypes) !== '["main_frame"]') errors.push(`${at}: top-level page loads only`);
    if (JSON.stringify(condition.requestMethods) !== '["get"]') errors.push(`${at}: GET requests only`);
    const match = typeof condition.urlFilter === 'string' ? FILTER_RE.exec(condition.urlFilter) : null;
    if (!match) errors.push(`${at}: urlFilter must look like ?name= or &name=`);
    else if (Array.isArray(names) && !names.includes(match[2])) errors.push(`${at}: the matched parameter must be one that is removed`);
  });
  return errors;
}
