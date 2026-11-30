// First-run welcome page. Uses textContent only (never innerHTML). The only change it can make is the
// protection level, through the same validated "setLevel" request the popup uses.
import { PRESETS } from '../shared/welcome.js';

const $ = (id) => document.getElementById(id);

function showStatus(text, isError = false) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('error', isError);
}

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response || !response.ok) throw new Error((response && response.error) || 'Request failed');
  return response.settings;
}

function buildCards(current) {
  const form = $('presets');
  for (const preset of PRESETS) {
    const label = document.createElement('label');
    label.className = 'card';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'level';
    input.value = preset.level;
    input.checked = preset.level === current;
    const title = document.createElement('strong');
    title.textContent = preset.title;
    if (preset.recommended) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = ' (recommended)';
      title.append(tag);
    }
    const text = document.createElement('span');
    text.textContent = preset.text;
    label.append(input, title, text);
    form.append(label);
  }
}

async function init() {
  const settings = await send({ type: 'getSettings' });
  buildCards(settings.level);

  $('presets').addEventListener('change', async (e) => {
    const value = e.target.value; // read before awaiting
    try {
      await send({ type: 'setLevel', value });
      const name = PRESETS.find((p) => p.level === value);
      showStatus(`Saved: ${name ? name.title : value}. Reload open pages for it to apply.`);
    } catch (err) {
      showStatus(err instanceof Error ? err.message : 'Could not save', true);
    }
  });
  $('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('close').addEventListener('click', () => window.close());
}

init().catch((err) => showStatus(err instanceof Error ? err.message : 'Could not load settings', true));
