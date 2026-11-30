// Turns EasyList / Adblock Plus network filters into Chrome declarativeNetRequest rules.
// BUILD-TIME ONLY: used by "npm run lists". The extension never downloads or parses filter lists;
// it only loads the finished JSON files that were validated here and ship inside the package.
//
// Only filters Chrome can express exactly are converted. Everything else is skipped and COUNTED by
// reason, so the build report shows what was left out:
//   cosmetic rules (##, #@#, scriptlets), regex filters, options such as redirect / removeparam / csp /
//   popup / document / all / match-case, domain=google.* entries, non-ASCII or very short patterns.
//
// Rules from this file can never block page navigation: every rule lists resource types and none of
// them is main_frame. The project validator (src/shared/rules-validate.js) checks every output too.
import { normalizeHost } from '../../src/shared/settings.js';

export const DEFAULT_TYPES = Object.freeze([
  'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'media', 'websocket', 'other'
]);
// Blocks 1, exceptions 2, $important 3. The pop-under rules (priority 4, see src/shared/rules.js) sit above
// all of them, and a paused site (priority 100) beats everything.
export const PRIORITY = Object.freeze({ block: 1, allow: 2, important: 3 });
export const DOMAINS_PER_RULE = 500;
export const MAX_PATTERN_LENGTH = 200;
const MIN_PATTERN_CORE = 4;

const TYPE_ALIASES = {
  script: 'script', image: 'image', stylesheet: 'stylesheet', object: 'object', 'object-subrequest': 'object',
  xmlhttprequest: 'xmlhttprequest', xhr: 'xmlhttprequest', subdocument: 'sub_frame', ping: 'ping',
  media: 'media', font: 'font', websocket: 'websocket', other: 'other'
};
const COSMETIC = /#[@?$%]*#|#@?\+js\(|\$\$/;
const OPTIONS = /^~?[a-z][a-z0-9_-]*(?:=[^,]*)?(?:,~?[a-z][a-z0-9_-]*(?:=[^,]*)?)*$/i;
const HOST_PATTERN = /^\|\|([a-z0-9][a-z0-9.-]*[a-z0-9])\^$/;

function splitOptions(line) {
  const i = line.lastIndexOf('$');
  if (i >= 0 && OPTIONS.test(line.slice(i + 1))) return [line.slice(0, i), line.slice(i + 1)];
  return [line, ''];
}

/**
 * Parses one filter line. Returns { skip: 'reason' } or { filter } where filter is
 * { allow, important, pattern, host, types, domainType, initiators, excludedInitiators }.
 * host is set only for a plain "||host^" pattern. Never throws.
 */
export function parseFilter(raw) {
  if (typeof raw !== 'string') return { skip: 'comment' };
  let line = raw.trim();
  if (line === '' || line[0] === '!' || line[0] === '[') return { skip: 'comment' };
  if (COSMETIC.test(line)) return { skip: 'cosmetic' };

  let allow = false;
  if (line.startsWith('@@')) {
    allow = true;
    line = line.slice(2);
  }
  const [rawPattern, optionText] = splitOptions(line);

  if (!/^[\x21-\x7e]+$/.test(rawPattern)) return { skip: rawPattern === '' ? 'too-short-or-broad' : 'non-ascii-or-space' };
  if (rawPattern.length > 2 && rawPattern[0] === '/' && rawPattern[rawPattern.length - 1] === '/') return { skip: 'regex' };

  const pattern = rawPattern.toLowerCase().replace(/^\*+/, '').replace(/\*+$/, '');
  if (pattern.length > MAX_PATTERN_LENGTH) return { skip: 'too-long' };
  if (pattern.replace(/[|^*]/g, '').length < MIN_PATTERN_CORE) return { skip: 'too-short-or-broad' };
  const inner = pattern.replace(/^\|\|?/, '').replace(/\|$/, '');
  if (inner.includes('|')) return { skip: 'invalid-pattern' };

  const hostMatch = HOST_PATTERN.exec(pattern);
  const host = hostMatch && hostMatch[1].includes('.') && normalizeHost(hostMatch[1]) === hostMatch[1] ? hostMatch[1] : null;

  let types = null;
  const negated = [];
  let domainType = null;
  let important = false;
  const initiators = [];
  const excludedInitiators = [];

  for (const option of optionText === '' ? [] : optionText.split(',')) {
    const not = option[0] === '~';
    const body = not ? option.slice(1) : option;
    const eq = body.indexOf('=');
    const name = (eq >= 0 ? body.slice(0, eq) : body).toLowerCase();
    const value = eq >= 0 ? body.slice(eq + 1) : null;

    if (name === 'third-party' || name === '3p') domainType = not ? 'firstParty' : 'thirdParty';
    else if (name === 'first-party' || name === '1p') domainType = not ? 'thirdParty' : 'firstParty';
    else if (name === 'important' && value === null && !not) important = true;
    else if (name === 'badfilter') return { skip: 'badfilter' };
    else if (name === 'domain' && value !== null && !not) {
      for (const part of value.split('|')) {
        const exclude = part[0] === '~';
        const d = (exclude ? part.slice(1) : part).toLowerCase();
        if (d === '' || normalizeHost(d) !== d) return { skip: 'domain-entity-or-wildcard' };
        (exclude ? excludedInitiators : initiators).push(d);
      }
    } else if (TYPE_ALIASES[name] !== undefined && value === null) {
      if (not) negated.push(TYPE_ALIASES[name]);
      else (types ??= []).push(TYPE_ALIASES[name]);
    } else {
      return { skip: `unsupported-option:${name}` };
    }
  }

  if (allow && important) return { skip: 'important-exception' };
  const finalTypes = [...new Set(types ?? DEFAULT_TYPES)].filter((t) => !negated.includes(t));
  if (finalTypes.length === 0) return { skip: 'no-resource-types' };

  return {
    filter: {
      allow, important, pattern, host, types: finalTypes, domainType,
      initiators: [...new Set(initiators)], excludedInitiators: [...new Set(excludedInitiators)]
    }
  };
}

/** For a "...$badfilter" line, returns the filter text it switches off; otherwise null. */
export function withoutBadfilter(raw) {
  if (typeof raw !== 'string') return null;
  const line = raw.trim();
  if (line === '' || line[0] === '!') return null;
  const [pattern, optionText] = splitOptions(line);
  if (optionText === '') return null;
  const options = optionText.split(',');
  if (!options.includes('badfilter')) return null;
  const rest = options.filter((o) => o !== 'badfilter');
  return rest.length > 0 ? `${pattern}$${rest.join(',')}` : pattern;
}

/** Reads the title, version and licence lines from the top of a list. */
export function readHeader(text) {
  const header = { title: null, version: null, license: null, lastModified: null };
  const keys = { title: 'title', version: 'version', licence: 'license', license: 'license', 'last modified': 'lastModified' };
  for (const line of String(text ?? '').split(/\r?\n/).slice(0, 40)) {
    const m = /^!\s*(Title|Version|Licen[cs]e|Last modified)\s*:\s*(.+?)\s*$/i.exec(line);
    if (m && header[keys[m[1].toLowerCase()]] === null) header[keys[m[1].toLowerCase()]] = m[2];
  }
  return header;
}

const sorted = (list) => [...list].sort();
const bump = (counter, key) => { counter[key] = (counter[key] ?? 0) + 1; };

/**
 * Converts a whole list. Returns { items, skipped, counts }.
 *  items   [{ rule, kind }] with no ids yet; kind is 'exception', 'domain', 'path' or 'generic',
 *          already in loading order: exceptions, whole domains, domain+path, everything else.
 *  skipped how many lines were left out, by reason
 *  counts  { filterLines, convertedFilters, rules }
 * Many "||host^" filters with the same options become ONE Chrome rule naming up to DOMAINS_PER_RULE
 * hosts (Chrome counts rules, not hosts), so there are far fewer rules than filters.
 * The output is deterministic.
 */
export function convertList(text) {
  const lines = typeof text === 'string' ? text.split(/\r?\n/) : [];
  const skipped = {};
  const switchedOff = new Set();
  for (const line of lines) {
    const target = withoutBadfilter(line);
    if (target !== null) switchedOff.add(target.trim());
  }

  let filterLines = 0;
  const filters = [];
  for (const line of lines) {
    const result = parseFilter(line);
    if (result.skip === 'comment') continue;
    filterLines++;
    if (result.skip) {
      bump(skipped, result.skip);
    } else if (switchedOff.has(line.trim())) {
      bump(skipped, 'badfilter-target');
    } else {
      filters.push(result.filter);
    }
  }

  const base = (f) => ({
    resourceTypes: sorted(f.types),
    ...(f.domainType ? { domainType: f.domainType } : {}),
    ...(f.initiators.length ? { initiatorDomains: sorted(f.initiators) } : {}),
    ...(f.excludedInitiators.length ? { excludedInitiatorDomains: sorted(f.excludedInitiators) } : {})
  });
  const make = (f, extra) => ({
    action: { type: f.allow ? 'allow' : 'block' },
    priority: f.important ? PRIORITY.important : f.allow ? PRIORITY.allow : PRIORITY.block,
    condition: { ...extra, ...base(f) }
  });

  const groups = new Map();
  const singles = new Map();
  for (const f of filters) {
    if (f.host) {
      const key = JSON.stringify([f.allow, f.important, base(f)]);
      const group = groups.get(key) ?? { f, key, hosts: new Set() };
      group.hosts.add(f.host);
      groups.set(key, group);
    } else {
      const rule = make(f, { urlFilter: f.pattern });
      singles.set(JSON.stringify(rule), { rule, allow: f.allow, anchored: f.pattern.startsWith('||') });
    }
  }

  const domainItems = [...groups.values()]
    .sort((a, b) => b.hosts.size - a.hosts.size || (a.key < b.key ? -1 : 1))
    .flatMap((g) => {
      const hosts = sorted(g.hosts);
      const out = [];
      for (let i = 0; i < hosts.length; i += DOMAINS_PER_RULE) {
        out.push({ rule: make(g.f, { requestDomains: hosts.slice(i, i + DOMAINS_PER_RULE) }), allow: g.f.allow });
      }
      return out;
    });
  const singleItems = [...singles.values()].sort((a, b) => (a.rule.condition.urlFilter < b.rule.condition.urlFilter ? -1 : a.rule.condition.urlFilter > b.rule.condition.urlFilter ? 1 : 0));

  const items = [
    ...domainItems.filter((i) => i.allow).map((i) => ({ rule: i.rule, kind: 'exception' })),
    ...singleItems.filter((i) => i.allow).map((i) => ({ rule: i.rule, kind: 'exception' })),
    ...domainItems.filter((i) => !i.allow).map((i) => ({ rule: i.rule, kind: 'domain' })),
    ...singleItems.filter((i) => !i.allow && i.anchored).map((i) => ({ rule: i.rule, kind: 'path' })),
    ...singleItems.filter((i) => !i.allow && !i.anchored).map((i) => ({ rule: i.rule, kind: 'generic' }))
  ];
  return { items, skipped, counts: { filterLines, convertedFilters: filters.length, rules: items.length } };
}

/**
 * Splits converted lists into the three bundled files.
 *   core     the first coreCap rules of the ad list (exceptions, then domains, then domain+path)
 *   extended the next extendedCap rules of the ad list (the generic pattern rules)
 *   privacy  the first privacyCap rules of the tracker list
 * Ids run 1..n inside each file. Rules that do not fit a budget are counted in "dropped".
 */
export function buildTiers(adItems, privacyItems, caps) {
  const number = (items) => items.map((it, i) => ({ id: i + 1, ...it.rule }));
  const core = number(adItems.slice(0, caps.coreCap));
  const extended = number(adItems.slice(caps.coreCap, caps.coreCap + caps.extendedCap));
  const privacy = number(privacyItems.slice(0, caps.privacyCap));
  const dropped = Math.max(0, adItems.length - caps.coreCap - caps.extendedCap) + Math.max(0, privacyItems.length - caps.privacyCap);
  return { core, extended, privacy, dropped };
}
