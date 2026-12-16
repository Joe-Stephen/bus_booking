// Pure TypeScript ISO 18004 QR Code SVG generator (Byte mode, EC Level L, Versions 1..6)

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[(GF_LOG[a]! + GF_LOG[b]!) % 255]!;
}

function rsGeneratorPoly(ecLen: number): number[] {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j] = next[j]! ^ poly[j]!;
      next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const work = new Uint8Array(data.length + ecLen);
  work.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = work[i]!;
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        work[i + j] = work[i + j]! ^ gfMul(gen[j]!, coef);
      }
    }
  }
  return work.slice(data.length);
}

interface VersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecPerBlock: number;
  blocks: number;
  alignment: number[];
}

// EC Level L specs for Versions 2, 4, 5, 6 (supports up to 134 bytes)
const VERSIONS: VersionSpec[] = [
  { version: 2, size: 25, dataCodewords: 34, ecPerBlock: 10, blocks: 1, alignment: [6, 18] },
  { version: 4, size: 33, dataCodewords: 80, ecPerBlock: 20, blocks: 1, alignment: [6, 26] },
  { version: 5, size: 37, dataCodewords: 108, ecPerBlock: 26, blocks: 1, alignment: [6, 30] },
  { version: 6, size: 41, dataCodewords: 136, ecPerBlock: 18, blocks: 2, alignment: [6, 34] },
];

// Format strings for EC Level L (01) and masks 0..7 with BCH + XOR 0x5412
const FORMAT_L_MASKS = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976];

function encodeBytes(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8); // Char count (8 bits for versions 1..9)
  for (const b of bytes) pushBits(b, 8);

  const totalDataBits = spec.dataCodewords * 8;
  const term = Math.min(4, totalDataBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length / 8; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bits[i * 8 + b]!;
    codewords[i] = val;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < spec.dataCodewords; i++, p++) {
    codewords[i] = padBytes[p % 2]!;
  }

  const blockSize = spec.dataCodewords / spec.blocks;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = codewords.slice(b * blockSize, (b + 1) * blockSize);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
  }

  const out: number[] = [];
  for (let i = 0; i < blockSize; i++) {
    for (const db of dataBlocks) out.push(db[i]!);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const eb of ecBlocks) out.push(eb[i]!);
  }
  return Uint8Array.from(out);
}

export function buildQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = VERSIONS.find((v) => v.dataCodewords - 2 >= bytes.length);
  if (!spec) {
    throw new Error('QR payload exceeds supported length');
  }

  const n = spec.size;
  const modules: Array<Array<boolean | null>> = Array.from({ length: n }, () =>
    new Array<boolean | null>(n).fill(null),
  );
  const reserved: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));

  const setModule = (r: number, c: number, dark: boolean, isReserved = true) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    modules[r]![c] = dark;
    if (isReserved) reserved[r]![c] = true;
  };

  const placeFinder = (top: number, left: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = top + r;
        const cc = left + c;
        if (rr < 0 || rr >= n || cc < 0 || cc >= n) continue;
        const dark =
          r >= 0 &&
          r <= 6 &&
          c >= 0 &&
          c <= 6 &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        setModule(rr, cc, dark, true);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Alignment patterns
  for (const r of spec.alignment) {
    for (const c of spec.alignment) {
      if (reserved[r]?.[c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setModule(r + dr, c + dc, dark, true);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    const dark = i % 2 === 0;
    if (!reserved[6]![i]) setModule(6, i, dark, true);
    if (!reserved[i]![6]) setModule(i, 6, dark, true);
  }

  // Dark module & reserve format info areas
  setModule(n - 8, 8, true, true);
  for (let i = 0; i < 9; i++) {
    if (!reserved[8]![i]) reserved[8]![i] = true;
    if (!reserved[i]![8]) reserved[i]![8] = true;
  }
  for (let i = n - 8; i < n; i++) {
    reserved[8]![i] = true;
    reserved[i]![8] = true;
  }

  const codewords = encodeBytes(bytes, spec);
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (const c of [right, right - 1]) {
        if (reserved[r]![c]) continue;
        const bit =
          bitIdx < totalBits
            ? ((codewords[bitIdx >>> 3]! >>> (7 - (bitIdx & 7))) & 1) === 1
            : false;
        bitIdx += 1;
        // Apply mask 0: (r + c) % 2 === 0
        const masked = (r + c) % 2 === 0 ? !bit : bit;
        modules[r]![c] = masked;
      }
    }
    upward = !upward;
  }

  // Write format info for EC Level L, mask 0
  const fmt = FORMAT_L_MASKS[0]!;
  for (let i = 0; i < 15; i++) {
    const dark = ((fmt >>> i) & 1) === 1;
    if (i < 6) modules[i]![8] = dark;
    else if (i < 8) modules[i + 1]![8] = dark;
    else modules[n - 15 + i]![8] = dark;

    if (i < 8) modules[8]![n - 1 - i] = dark;
    else if (i < 9) modules[8]![15 - i] = dark;
    else modules[8]![14 - i] = dark;
  }

  return modules.map((row) => row.map((v) => Boolean(v)));
}

export function renderQrSvg(text: string, sizePx = 220): string {
  const matrix = buildQrMatrix(text);
  const quiet = 4;
  const total = matrix.length + quiet * 2;
  const rects: string[] = [];

  for (let r = 0; r < matrix.length; r++) {
    const row = matrix[r]!;
    for (let c = 0; c < row.length; c++) {
      if (row[c]) {
        rects.push(`<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1" />`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><g fill="#111827">${rects.join('')}</g></svg>`;
}
