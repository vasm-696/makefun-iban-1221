import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

// Bulk IBAN checksum validator.
// One pass over the raw bytes: spaces are skipped, a-z is folded to A-Z,
// and the rearranged number's value mod 97 is accumulated incrementally
// (digits shift by 10, letters by 100 and add 10-35). The first four
// characters belong at the end of the rearranged number, so the body
// (characters from the fifth on) is accumulated as it is read and the
// head is folded in at the end: head is six decimal digits, and
// 10^6 mod 97 = 27, so total = body * 27 + head (mod 97).
// The accumulator is only reduced once it passes 10^12: the next step
// multiplies by at most 100 and adds at most 35, so every intermediate
// stays below 10^14 + 35, far inside the exactly representable
// integers (< 2^53), and the % 97 of such an integer is exact. That
// halves the reductions versus a 10^7 threshold (one per ~6 letters
// or ~12 digits instead of one per ~4 letters or ~7 digits).

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const names = readdirSync(inDir);
let name = names[0];
for (let k = 0; k < names.length; k++) {
  if (names[k].endsWith('.in')) { name = names[k]; break; }
}
const buf = readFileSync(inDir + '/' + name);
const n = buf.length;

// Worst case output is 11 bytes per line; a line is at least 1 byte
// (its LF), but real inputs are far denser. Start with one byte of
// output space per input byte and grow if a run of empty lines needs it.
let out = Buffer.allocUnsafe(n + 64);
let o = 0;

let i = 0;
while (i < n) {
  if (o + 11 > out.length) {
    const bigger = Buffer.allocUnsafe(out.length * 2 + 64);
    out.copy(bigger, 0, 0, o);
    out = bigger;
  }

  // Peel the first four non-space characters, validating their kinds.
  // c0/c1: country letters (kept for the answer), d2/d3: check digits.
  let c0 = 0, c1 = 0, d2 = 0, d3 = 0;
  let stage = 0; // how many head characters have been accepted
  let bad = false; // line is certainly INVALID, but CC may still be known
  let xx = false; // first two characters are not both letters

  // Fast path: most lines open with the four head characters directly
  // (compact, or grouped from the first character), in either case.
  // b | 32 lands in a-z exactly when b is in A-Z or a-z, so two range
  // checks fold and validate each country letter at once; the folded
  // value minus 32 is the upper-case letter. A match cannot span a
  // newline (LF is neither letter nor digit), and reads past the end
  // give undefined, whose | 32 is 0 and whose digit checks fail, so
  // no length guard is needed. Anything else (leading spaces, a space
  // or a bad character inside the head, a short line) falls through
  // to the character-at-a-time peel below, which re-reads from i.
  const h0 = buf[i] | 32, h1 = buf[i + 1] | 32;
  const h2 = buf[i + 2], h3 = buf[i + 3];
  if (h0 >= 97 && h0 <= 122 && h1 >= 97 && h1 <= 122 &&
      h2 >= 48 && h2 <= 57 && h3 >= 48 && h3 <= 57) {
    c0 = h0 - 32; c1 = h1 - 32; d2 = h2 - 48; d3 = h3 - 48;
    stage = 4;
    i += 4;
  } else while (i < n) {
    let b = buf[i++];
    if (b === 32) continue;
    if (b === 10) break;
    if (b >= 97 && b <= 122) b -= 32;
    if (stage < 2) {
      if (b < 65 || b > 90) { xx = true; break; }
      if (stage === 0) c0 = b; else c1 = b;
    } else {
      if (b < 48 || b > 57) { bad = true; break; }
      if (stage === 2) d2 = b - 48; else d3 = b - 48;
    }
    if (++stage === 4) break;
  }

  if (stage < 4) {
    // Line ended (or broke) inside the head. If we broke on a bad
    // character, skip to the newline; if we broke on the newline or
    // EOF, i is already positioned for the next line.
    if (xx || bad) {
      const nl = buf.indexOf(10, i);
      i = nl === -1 ? n : nl + 1;
    }
    if (xx || stage < 2) {
      out[o++] = 88; out[o++] = 88; // XX
    } else {
      out[o++] = c0; out[o++] = c1;
    }
    out[o++] = 32;
    out[o++] = 73; out[o++] = 78; out[o++] = 86; out[o++] = 65;
    out[o++] = 76; out[o++] = 73; out[o++] = 68; out[o++] = 10;
    continue;
  }

  // Body: alphanumeric characters until the newline. Most bodies are
  // digit runs (compact, or groups of four between spaces), so a digit
  // whose successor is also a digit is folded in as a pair: one loop
  // turn, one multiply by 100, for two characters. The pair counts as
  // two towards the length (the extra len++ below, the shared one
  // after the branch), and acc at the top of a turn is at most 10^12,
  // so acc * 100 + 99 stays exact just as a letter step does. A digit
  // at end of input peeks buf[n], which is undefined and fails the
  // range check, so it takes the single-digit path.
  let len = 4;
  let acc = 0;
  let ok = true;
  while (i < n) {
    const b = buf[i++];
    if (b >= 48 && b <= 57) {
      const b2 = buf[i];
      if (b2 >= 48 && b2 <= 57) {
        i++;
        len++;
        acc = acc * 100 + (b - 48) * 10 + (b2 - 48);
      } else {
        acc = acc * 10 + (b - 48);
      }
    } else if (b >= 65 && b <= 90) {
      acc = acc * 100 + (b - 55);
    } else if (b === 32) {
      continue;
    } else if (b >= 97 && b <= 122) {
      acc = acc * 100 + (b - 87);
    } else if (b === 10) {
      break;
    } else {
      ok = false;
      break;
    }
    if (++len > 34) { ok = false; break; }
    if (acc > 1000000000000) acc %= 97;
  }
  if (!ok) {
    const nl = buf.indexOf(10, i);
    i = nl === -1 ? n : nl + 1;
  }

  const head = ((c0 - 55) * 100 + (c1 - 55)) * 100 + d2 * 10 + d3;
  const valid = ok && len >= 15 && ((acc % 97) * 27 + head) % 97 === 1;

  out[o++] = c0; out[o++] = c1; out[o++] = 32;
  if (valid) {
    out[o++] = 86; out[o++] = 65; out[o++] = 76; out[o++] = 73;
    out[o++] = 68; out[o++] = 10;
  } else {
    out[o++] = 73; out[o++] = 78; out[o++] = 86; out[o++] = 65;
    out[o++] = 76; out[o++] = 73; out[o++] = 68; out[o++] = 10;
  }
}

const id = name.endsWith('.in') ? name.slice(0, -3) : name;
writeFileSync(outDir + '/' + id + '.out', out.subarray(0, o));
