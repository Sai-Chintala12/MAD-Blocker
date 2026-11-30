// Decides whether a message from the element picker may add a hide rule. Pure and tested.
//
// The picker runs inside web pages, so the worker treats its message with care:
//  - it must come from MAD Blocker's own content script (sender.id), in the TOP frame of a real tab
//  - the website the rule is for is taken from the SENDER's address, never from the message, so a
//    page can never make the picker add a rule for a different site
//  - the selector is only a string here; addCustomSelector() runs the full strict safety check on it
import { normalizeHost } from './settings.js';

export const PICKER_ADD = 'pickerAdd';

/** Returns { host, selector } when the request is acceptable, otherwise null. */
export function parsePickerRequest(message, sender, extensionId) {
  if (message === null || typeof message !== 'object' || message.type !== PICKER_ADD) return null;
  if (typeof message.selector !== 'string') return null;
  if (sender === null || typeof sender !== 'object') return null;
  if (typeof extensionId !== 'string' || extensionId === '' || sender.id !== extensionId) return null;
  if (sender.tab === undefined || sender.tab === null || sender.frameId !== 0) return null;
  let url;
  try {
    url = new URL(sender.url);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  // Rules for a site also cover its subdomains, so "www.example.com" becomes "example.com".
  const host = normalizeHost(url.hostname.replace(/^www\./, ''));
  return host ? { host, selector: message.selector } : null;
}
