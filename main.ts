// Top-10 word frequency, built for CPU time in a single cold run.
//
// The scan is a tight byte loop over the raw Buffer. Each word of up to
// 11 letters is folded into one exact integer key as it is scanned
// (key = key*27 + letter value 1..26; base-27 digits are never zero, so
// the key is unique per word and stays below 27^11 < 2^53), and counted
// in a Map keyed by that integer -- no string is allocated per word.
// Longer words fall back to a Map keyed by the word itself. Selection
// keeps the best ten seen so far, decoding a key back to its word only
// for entries that can still make the top ten. If a pathological input
// ties so many entries at the threshold that decoding them all would
// dominate, selection switches to comparing keys numerically: scaling a
// key by 27^(11-length) puts its letters in fixed base-27 positions, so
// numeric order of scaled keys is exactly lexicographic word order.
//
// --no-opt: for a one-shot run over a few MB, V8's optimizing compiler
// costs more CPU than it saves; baseline execution of this small loop
// plus the native Map is cheaper overall (measured, cold, per size).
require('node:v8').setFlagsFromString('--no-opt');
const { readdirSync, readFileSync, writeFileSync, mkdirSync } = require('node:fs');

const POW27 = [1, 27, 729, 19683, 531441, 14348907, 387420489,
  10460353203, 282429536481, 7625597484987, 205891132094649];

function decodeKey(key) {
  const chars = [];
  while (key > 0) {
    const digit = key % 27;
    chars.push(String.fromCharCode(96 + digit));
    key = (key - digit) / 27;
  }
  return chars.reverse().join('');
}

function decodeScaled(e) {
  let word = '';
  for (let pos = 0; pos < 11; pos++) {
    const digit = Math.floor(e / POW27[10 - pos]) % 27;
    if (digit === 0) break;
    word += String.fromCharCode(96 + digit);
  }
  return word;
}

// Scale a scan key so numeric order matches lexicographic order.
function scaleKey(key) {
  let len = 1;
  while (key >= POW27[len]) len++;
  return key * POW27[11 - len];
}

function solve(buf) {
  const counts = new Map();
  let long = null;
  const n = buf.length;
  let i = 0;
  while (i < n) {
    while (i < n && buf[i] < 97) i++;
    if (i >= n) break;
    const start = i;
    let key = 0;
    while (i < n) {
      const code = buf[i];
      if (code < 97) break;
      key = key * 27 + (code - 96);
      i++;
    }
    if (i - start <= 11) {
      counts.set(key, (counts.get(key) | 0) + 1);
    } else {
      if (long === null) long = new Map();
      const word = buf.toString('latin1', start, i);
      long.set(word, (long.get(word) | 0) + 1);
    }
  }

  const topWords = [];
  const topCounts = [];
  let minCount = -1;
  let decodes = 0;
  let topScaled = null; // non-null once selection switches to numeric

  counts.forEach((c, k) => {
    if (topScaled !== null) {
      const e = scaleKey(k);
      if (topCounts.length === 10 &&
          (c < topCounts[9] || (c === topCounts[9] && e >= topScaled[9]))) return;
      let j = topCounts.length < 10 ? topCounts.length : 9;
      while (j > 0 && (topCounts[j - 1] < c ||
             (topCounts[j - 1] === c && topScaled[j - 1] > e))) {
        topScaled[j] = topScaled[j - 1];
        topCounts[j] = topCounts[j - 1];
        j--;
      }
      topScaled[j] = e;
      topCounts[j] = c;
      return;
    }
    if (c < minCount) return;
    if (++decodes > 4096) {
      // Too many tied candidates to decode: switch to numeric compare.
      topScaled = topWords.map((word) => {
        let key = 0;
        for (let p = 0; p < word.length; p++) key = key * 27 + (word.charCodeAt(p) - 96);
        return key * POW27[11 - word.length];
      });
      const e = scaleKey(k);
      if (topCounts.length === 10 &&
          (c < topCounts[9] || (c === topCounts[9] && e >= topScaled[9]))) return;
      let j = topCounts.length < 10 ? topCounts.length : 9;
      while (j > 0 && (topCounts[j - 1] < c ||
             (topCounts[j - 1] === c && topScaled[j - 1] > e))) {
        topScaled[j] = topScaled[j - 1];
        topCounts[j] = topCounts[j - 1];
        j--;
      }
      topScaled[j] = e;
      topCounts[j] = c;
      return;
    }
    const word = decodeKey(k);
    if (topCounts.length === 10 && c === minCount && word > topWords[9]) return;
    let j = topCounts.length < 10 ? topCounts.length : 9;
    while (j > 0 && (topCounts[j - 1] < c ||
           (topCounts[j - 1] === c && topWords[j - 1] > word))) {
      topWords[j] = topWords[j - 1];
      topCounts[j] = topCounts[j - 1];
      j--;
    }
    topWords[j] = word;
    topCounts[j] = c;
    if (topCounts.length === 10) minCount = topCounts[9];
  });

  if (topScaled !== null) {
    for (let j = 0; j < topScaled.length; j++) topWords[j] = decodeScaled(topScaled[j]);
    topWords.length = topScaled.length;
    if (topCounts.length === 10) minCount = topCounts[9];
  }

  if (long !== null) {
    long.forEach((c, word) => {
      if (c < minCount) return;
      if (topCounts.length === 10 && c === minCount && word > topWords[9]) return;
      let j = topCounts.length < 10 ? topCounts.length : 9;
      while (j > 0 && (topCounts[j - 1] < c ||
             (topCounts[j - 1] === c && topWords[j - 1] > word))) {
        topWords[j] = topWords[j - 1];
        topCounts[j] = topCounts[j - 1];
        j--;
      }
      topWords[j] = word;
      topCounts[j] = c;
      if (topCounts.length === 10) minCount = topCounts[9];
    });
  }

  let out = '';
  for (let j = 0; j < topCounts.length; j++) {
    out += topWords[j] + ' ' + topCounts[j] + '\n';
  }
  return out;
}

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

for (const name of readdirSync(inputDir)) {
  if (!name.endsWith('.in')) continue;
  const result = solve(readFileSync(inputDir + '/' + name));
  const outPath = outputDir + '/' + name.slice(0, -3) + '.out';
  try {
    writeFileSync(outPath, result);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    mkdirSync(outputDir, { recursive: true });
    writeFileSync(outPath, result);
  }
}
