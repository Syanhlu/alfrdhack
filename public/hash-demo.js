import { fingerprint, fingerprintInput } from './journey-verifier.js';

const panel = document.querySelector('#hash-demo');
const field = panel.querySelector('#hash-temp');
const verdict = panel.querySelector('#hash-verdict');
const computed = panel.querySelector('#hash-computed');
const input = panel.querySelector('#hash-input');

async function loadDemo() {
  const response = await fetch('/hash-demo-batch.json');
  if (!response.ok) throw Error('The archived readings could not be loaded.');
  const batch = await response.json();
  const { payload, signature, receipt } = batch;
  const original = payload.samples.at(-1);
  const link = panel.querySelector('#hash-receipt');
  link.href = 'https://explorer.solana.com/tx/' + receipt.signature + '?cluster=devnet#ix-1';
  link.hidden = false;
  panel.querySelector('#hash-recorded').textContent = receipt.digest;
  if (await fingerprint(batch) !== receipt.digest) throw Error('The archived readings already differ from the recorded hash.');

  panel.querySelector('#hash-reading').textContent =
    'Original reading · ' + payload.tripId + ' · ' + original.at.slice(11, 19) + ' UTC · ' + original.temp + '°C · door ' + original.door;
  let edit = 0;
  async function rehash() {
    const version = ++edit;
    const temp = field.valueAsNumber;
    computed.textContent = '';
    input.textContent = '';
    delete verdict.dataset.match;
    if (!Number.isFinite(temp)) {
      verdict.textContent = 'Enter a temperature to compare the hashes.';
      return;
    }
    const copy = { payload: structuredClone(payload), signature };
    copy.payload.samples.at(-1).temp = temp;
    input.textContent = fingerprintInput(copy);
    verdict.textContent = 'Calculating SHA-256…';
    try {
      const digest = await fingerprint(copy);
      if (edit !== version) return;
      computed.textContent = digest;
      const matches = digest === receipt.digest;
      verdict.dataset.match = String(matches);
      verdict.textContent = matches ? 'Match. Your copy has the same readings as the recorded batch.'
        : 'Mismatch. Changing ' + original.temp + '°C to ' + temp + '°C changed the hash.';
    } catch {
      if (edit === version) verdict.textContent = 'Your browser could not calculate SHA-256. Reload to try again.';
    }
  }
  function setTemperature(value) {
    field.value = String(value);
    return rehash();
  }
  field.addEventListener('input', rehash);
  panel.querySelector('#hash-edit').onclick = () => setTemperature(3);
  panel.querySelector('#hash-restore').onclick = () => setTemperature(original.temp);
  panel.querySelector('fieldset').disabled = false;
  await setTemperature(original.temp);
}
loadDemo().catch(error => {
  verdict.textContent = 'Hash check unavailable. ' + error.message;
});
