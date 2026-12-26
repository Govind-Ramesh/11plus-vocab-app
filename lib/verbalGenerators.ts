import type {
  VerbalOption,
  VerbalQuestion,
  VerbalTopic,
} from "./verbalTypes";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export const DETERMINISTIC_KEYS = new Set([
  "number-series",
  "letters-for-numbers",
  "complete-the-sum",
  "letter-series",
  "letter-pair-analogies",
  "word-cipher",
  "word-number-codes",
]);

const FOUR_LETTER_WORDS = Array.from(
  new Set(
    [
      "SHIP", "POTS", "HITS", "STOP", "TIPS", "SPOT", "POST", "OPTS", "TOPS",
      "CAST", "SEAT", "STAR", "CART", "ACTS", "CATS", "EATS", "EAST", "TEAS",
      "RATE", "TEAR", "TARE", "ARTS", "RATS", "CARE", "RACE", "ACRE", "SCAR",
      "TIME", "HEAT", "MELT", "SAIL", "TAME", "TEAM", "MATE", "MEAT", "LATE",
      "TALE", "SALE", "SEAL", "MEAL", "LAME", "MALE", "TIES", "SITE", "ITEM",
      "NAIL", "FIND", "FIST", "DIAL", "LAID", "LAND", "SAND", "BAND", "HAND",
      "LINE", "FINE", "DINE", "MIND", "KIND", "WIND", "LIST", "MIST", "FAST",
      "LAST", "PAST", "PART", "TRAP", "TRIP", "TAPE", "STEP", "PEST", "REST",
      "BEST", "NEST", "WEST", "TEST", "SENT", "TENT", "RENT", "BENT", "DENT",
      "NEAR", "FEAR", "BEAR", "PEAR", "DEAR", "HEAR", "READ", "LEAD", "HEAD",
      "REAL", "DEAL", "HEAL", "PEAL", "LEAP", "PLEA", "PALE", "TALL", "HALL",
      "PLAN", "PLAY", "CLAY", "FLAT", "CHAT", "THAT", "BEAT", "NEAT", "COAT",
      "BOAT", "GOAT", "ROAD", "LOAD", "TOAD", "SOAP", "SOUP", "POUR", "BLUE",
      "CLUE", "GLUE", "TRUE", "RULE", "MULE", "BASE", "CASE", "EASY", "ANTS",
      "LETS", "BETS", "NETS", "PETS", "SETS", "TENS", "PENS", "HENS", "KITE",
      "INTO", "PAIN", "POET", "NOTE", "TONE", "BONE", "CONE", "GONE", "PINE",
      "VINE", "WINE", "NINE", "SPIN", "SKIN", "CHIN", "THIN", "TWIN", "COIN",
      "JOIN", "MAIN", "RAIN", "GAIN", "FORE", "PILL", "NEWS", "TAPS", "CARS",
      "MEAN", "DRIP", "RIDE", "BAKE", "BIKE", "HYPE", "FOOT", "GOLD", "FIRE",
      "SNOW", "BOOK", "CARD", "DARK", "FARM", "GIFT", "HOME", "KING", "LAKE",
      "LAMP", "LEAF", "LION", "MILK", "MOON", "PARK", "RING", "SHOP", "SONG",
      "TREE", "WALL", "WORD",
    ].filter((w) => w.length === 4)
  )
);

function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pick<T>(arr: readonly T[]): T {
  return arr[randInt(0, arr.length - 1)];
}

export function shuffle<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function mod26(n: number): number {
  return ((n % 26) + 26) % 26;
}

function toLetter(idx: number): string {
  return ALPHABET[mod26(idx)];
}

function buildOptions(
  correct: string,
  distractors: string[]
): { options: VerbalOption[]; correct_options: string[] } {
  const uniqueWrong = Array.from(
    new Set(
      distractors
        .map((d) => d.trim())
        .filter((d) => d.length > 0 && d !== correct)
    )
  ).slice(0, 4);

  const combined = shuffle([correct, ...uniqueWrong]);
  const codes = ["A", "B", "C", "D", "E"];
  const options = combined.map((text, idx) => ({ code: codes[idx], text }));
  const correctCode = codes[combined.indexOf(correct)];
  return { options, correct_options: [correctCode] };
}

function buildNumberDistractors(answer: number, step = 2): string[] {
  const candidates = [
    answer + step,
    answer - step,
    answer + 1,
    answer - 1,
    answer + Math.max(2, step * 2),
    answer - Math.max(2, step * 2),
    answer + 10,
    answer - 10,
    answer + 3,
    answer - 3,
    answer + 5,
    answer - 5,
    answer + 7,
    answer + 12,
  ]
    .filter((n) => n >= 0 && n !== answer)
    .map(String);

  return shuffle(Array.from(new Set(candidates))).slice(0, 4);
}

// 1. Number Series
function generateNumberSeries(topic: VerbalTopic): Omit<VerbalQuestion, "id"> {
  const pattern = randInt(0, 4);
  let shown: number[] = [];
  let answer = 0;
  let stepHint = 2;
  let explanation = "";

  if (pattern === 0) {
    // Constant + or -
    const add = Math.random() < 0.55;
    const step = add ? randInt(4, 29) : -randInt(4, 18);
    const start = add ? randInt(12, 320) : randInt(Math.abs(step) * 6 + 4, 180);
    shown = Array.from({ length: 5 }, (_, i) => start + i * step);
    answer = start + 5 * step;
    stepHint = Math.abs(step);
    explanation = `Each number changes by ${step > 0 ? `+${step}` : step}. So ${shown[4]} ${step > 0 ? `+ ${step}` : `- ${Math.abs(step)}`} = ${answer}.`;
  } else if (pattern === 1) {
    // Growing or shrinking gap
    const up = Math.random() < 0.6;
    const d0 = randInt(1, 5);
    const inc = randInt(1, 2);
    const diffs = Array.from({ length: 5 }, (_, i) => d0 + i * inc);
    let current = up
      ? randInt(6, 35)
      : diffs.reduce((a, b) => a + b, 0) + randInt(12, 38);
    shown = [current];
    for (let i = 0; i < 4; i++) {
      current = up ? current + diffs[i] : current - diffs[i];
      shown.push(current);
    }
    answer = up ? current + diffs[4] : current - diffs[4];
    stepHint = diffs[4];
    const diffLabel = diffs.map((d) => (up ? `+${d}` : `-${d}`)).join(", ");
    explanation = `The jumps follow the pattern ${diffLabel}. So ${shown[4]} ${up ? `+ ${diffs[4]}` : `- ${diffs[4]}`} = ${answer}.`;
  } else if (pattern === 2) {
    // Alternating two interleaved series (7 shown -> ask 8th)
    const da = pick([-3, -2, -1, 1, 2, 3, 4]);
    let db = pick([-3, -2, -1, 1, 2, 3, 4]);
    if (db === da) db = db > 0 ? -db : Math.abs(db) + 1;
    const a0 = da < 0 ? randInt(30, 95) : randInt(10, 88);
    let b0 = db < 0 ? randInt(30, 95) : randInt(10, 88);
    if (b0 === a0) b0 += 4;
    for (let i = 0; i < 7; i++) {
      if (i % 2 === 0) shown.push(a0 + (i / 2) * da);
      else shown.push(b0 + Math.floor(i / 2) * db);
    }
    answer = b0 + 3 * db;
    stepHint = Math.max(1, Math.abs(db));
    explanation = `There are two alternating series. The 1st, 3rd, 5th, 7th change by ${da > 0 ? `+${da}` : da}. The 2nd, 4th, 6th (${shown[1]}, ${shown[3]}, ${shown[5]}) change by ${db > 0 ? `+${db}` : db}, so the 8th number is ${shown[5]} ${db > 0 ? `+ ${db}` : `- ${Math.abs(db)}`} = ${answer}.`;
  } else if (pattern === 3) {
    // Geometric multiply or divide
    const mode = pick(["mul2", "mul3", "div3"] as const);
    if (mode === "mul2") {
      const start = randInt(3, 28);
      shown = Array.from({ length: 4 }, (_, i) => start * Math.pow(2, i));
      answer = start * 16;
      stepHint = start * 2;
      explanation = `Each number is multiplied by 2 (×2). So ${shown[3]} × 2 = ${answer}.`;
    } else if (mode === "mul3") {
      const start = randInt(2, 9);
      shown = Array.from({ length: 4 }, (_, i) => start * Math.pow(3, i));
      answer = start * 81;
      stepHint = start * 9;
      explanation = `Each number is multiplied by 3 (×3). So ${shown[3]} × 3 = ${answer}.`;
    } else {
      const end = randInt(2, 7);
      shown = [end * 81, end * 27, end * 9, end * 3];
      answer = end;
      stepHint = Math.max(1, end);
      explanation = `Each number is divided by 3 (÷3). So ${shown[3]} ÷ 3 = ${answer}.`;
    }
  } else {
    // Multiply and adjust (x2 + 1, x3 - 1, etc.)
    const m = pick([2, 3]);
    const k = m === 3 ? pick([-1, 1]) : pick([-1, 1, 2]);
    const start = m === 3 ? randInt(2, 4) : randInt(3, 6);
    const len = m === 3 ? 4 : 5;
    let cur = start;
    shown = [cur];
    for (let i = 1; i < len; i++) {
      cur = cur * m + k;
      shown.push(cur);
    }
    answer = cur * m + k;
    stepHint = Math.max(2, Math.floor(answer * 0.1));
    explanation = `Each step multiplies by ${m} and then ${k > 0 ? `adds ${k}` : `subtracts ${Math.abs(k)}`}. So ${cur} × ${m} ${k > 0 ? `+ ${k}` : `- ${Math.abs(k)}`} = ${answer}.`;
  }

  const { options, correct_options } = buildOptions(
    String(answer),
    buildNumberDistractors(answer, stepHint)
  );

  return {
    topic_id: topic.id,
    topic_name: topic.topic_name,
    generator_key: topic.generator_key,
    instruction: "Find the number that continues the series in the most sensible way.",
    prompt: `${shown.join("   ")}   [?]`,
    show_alphabet: false,
    select_count: 1,
    options,
    correct_options,
    explanation,
  };
}

// 2. Letters for Numbers
function generateLettersForNumbers(
  topic: VerbalTopic
): Omit<VerbalQuestion, "id"> {
  const letters = ["A", "B", "C", "D", "E"];

  for (let attempt = 0; attempt < 120; attempt++) {
    const t = randInt(0, 3);
    let vals: number[] = [];
    let buildExpr: (map: (n: number) => string) => string;
    let buildEval: (map: (n: number) => string) => string;
    let answer = 0;

    if (t === 0) {
      // X * Y / Z + W (exact division: Y divisible by Z)
      const z = randInt(2, 6);
      const q = randInt(2, 6);
      const y = z * q;
      const x = randInt(2, 7);
      const w = randInt(1, 16);
      answer = x * q + w;
      vals = [x, y, z, w, answer];
      buildExpr = (m) => `${m(x)} × ${m(y)} ÷ ${m(z)} + ${m(w)} = [?]`;
      buildEval = (m) =>
        `${x} × ${y} ÷ ${z} + ${w} = ${x * q} + ${w} = ${answer}, which is ${m(answer)}.`;
    } else if (t === 1) {
      // X / Y * Z - W (exact division: X divisible by Y)
      const y = randInt(2, 8);
      const q = randInt(2, 6);
      const x = y * q;
      const z = randInt(2, 8);
      const temp = q * z;
      if (temp <= 4) continue;
      const w = randInt(1, Math.min(20, temp - 1));
      answer = temp - w;
      vals = [x, y, z, w, answer];
      buildExpr = (m) => `${m(x)} ÷ ${m(y)} × ${m(z)} − ${m(w)} = [?]`;
      buildEval = (m) =>
        `${x} ÷ ${y} × ${z} − ${w} = ${temp} − ${w} = ${answer}, which is ${m(answer)}.`;
    } else if (t === 2) {
      // X * Y - Z - W
      const x = randInt(3, 8);
      const y = randInt(4, 9);
      const prod = x * y;
      const z = randInt(2, Math.floor(prod / 2));
      const rem = prod - z;
      if (rem <= 2) continue;
      const w = randInt(1, rem - 1);
      answer = rem - w;
      vals = [x, y, z, w, answer];
      buildExpr = (m) => `${m(x)} × ${m(y)} − ${m(z)} − ${m(w)} = [?]`;
      buildEval = (m) =>
        `${x} × ${y} − ${z} − ${w} = ${prod} − ${z} − ${w} = ${answer}, which is ${m(answer)}.`;
    } else {
      // X * Y + Z - W
      const x = randInt(2, 7);
      const y = randInt(3, 8);
      const z = randInt(10, 42);
      const w = randInt(6, 38);
      answer = x * y + z - w;
      vals = [x, y, z, w, answer];
      buildExpr = (m) => `${m(x)} × ${m(y)} + ${m(z)} − ${m(w)} = [?]`;
      buildEval = (m) =>
        `${x} × ${y} + ${z} − ${w} = ${x * y} + ${z} − ${w} = ${answer}, which is ${m(answer)}.`;
    }

    if (
      vals.every((v) => Number.isInteger(v) && v >= 1 && v <= 99) &&
      new Set(vals).size === 5
    ) {
      const sorted = [...vals].sort((a, b) => a - b);
      const numToLet = new Map<number, string>();
      sorted.forEach((v, idx) => numToLet.set(v, letters[idx]));
      const m = (n: number) => numToLet.get(n)!;
      const keyStr = sorted.map((v, idx) => `${letters[idx]} = ${v}`).join(",  ");

      return {
        topic_id: topic.id,
        topic_name: topic.topic_name,
        generator_key: topic.generator_key,
        instruction:
          "If letters stand for numbers, work out the sum and choose its letter.",
        prompt: `If  ${keyStr}\n${buildExpr(m)}`,
        show_alphabet: false,
        select_count: 1,
        options: letters.map((l) => ({ code: l, text: l })),
        correct_options: [m(answer)],
        explanation: buildEval(m),
      };
    }
  }

  // Verified fallback
  return {
    topic_id: topic.id,
    topic_name: topic.topic_name,
    generator_key: topic.generator_key,
    instruction:
      "If letters stand for numbers, work out the sum and choose its letter.",
    prompt: "If  A = 2,  B = 3,  C = 4,  D = 6,  E = 12\nE ÷ C + B = [?]",
    show_alphabet: false,
    select_count: 1,
    options: letters.map((l) => ({ code: l, text: l })),
    correct_options: ["D"],
    explanation: "12 ÷ 4 + 3 = 3 + 3 = 6, which is D.",
  };
}

// 3. Complete the Sum
function generateCompleteTheSum(
  topic: VerbalTopic
): Omit<VerbalQuestion, "id"> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const t = randInt(0, 3);

    if (t === 0) {
      // a * b / c = d * e - [?]
      const c = randInt(2, 6);
      const q = randInt(2, 6);
      const a = randInt(2, 9);
      const b = c * q;
      const lhs = a * q;
      const d = randInt(3, 12);
      const e = randInt(3, 12);
      const rhsBase = d * e;
      const missing = rhsBase - lhs;
      if (missing >= 2 && missing <= 55) {
        const { options, correct_options } = buildOptions(
          String(missing),
          buildNumberDistractors(missing, 2)
        );
        return {
          topic_id: topic.id,
          topic_name: topic.topic_name,
          generator_key: topic.generator_key,
          instruction: "Find the number that makes both sides of the sum equal.",
          prompt: `${a} × ${b} ÷ ${c} = ${d} × ${e} − [?]`,
          show_alphabet: false,
          select_count: 1,
          options,
          correct_options,
          explanation: `Left side: ${a} × ${b} ÷ ${c} = ${lhs}. Right side: ${d} × ${e} = ${rhsBase}. So ${rhsBase} − ${lhs} = ${missing}.`,
        };
      }
    } else if (t === 1) {
      // a + b - c = d * e + [?]
      const d = randInt(4, 11);
      const e = randInt(3, 10);
      const rhsBase = d * e;
      const missing = randInt(5, 35);
      const lhs = rhsBase + missing;
      const c = randInt(8, 25);
      const a = randInt(18, Math.max(25, lhs));
      const b = lhs + c - a;
      if (b >= 5 && b <= 65) {
        const { options, correct_options } = buildOptions(
          String(missing),
          buildNumberDistractors(missing, 2)
        );
        return {
          topic_id: topic.id,
          topic_name: topic.topic_name,
          generator_key: topic.generator_key,
          instruction: "Find the number that makes both sides of the sum equal.",
          prompt: `${a} + ${b} − ${c} = ${d} × ${e} + [?]`,
          show_alphabet: false,
          select_count: 1,
          options,
          correct_options,
          explanation: `Left side: ${a} + ${b} − ${c} = ${lhs}. Right side: ${d} × ${e} = ${rhsBase}. So ${lhs} − ${rhsBase} = ${missing}.`,
        };
      }
    } else if (t === 2) {
      // a * b = c / d + [?]
      const a = randInt(11, 24);
      const b = randInt(3, 7);
      const lhs = a * b;
      const d = pick([2, 3, 4, 5]);
      const q = randInt(8, Math.min(45, lhs - 4));
      const c = q * d;
      const missing = lhs - q;
      if (c <= 220 && missing >= 4 && missing <= 75) {
        const { options, correct_options } = buildOptions(
          String(missing),
          buildNumberDistractors(missing, 5)
        );
        return {
          topic_id: topic.id,
          topic_name: topic.topic_name,
          generator_key: topic.generator_key,
          instruction: "Find the number that makes both sides of the sum equal.",
          prompt: `${a} × ${b} = ${c} ÷ ${d} + [?]`,
          show_alphabet: false,
          select_count: 1,
          options,
          correct_options,
          explanation: `Left side: ${a} × ${b} = ${lhs}. Right side: ${c} ÷ ${d} = ${q}. So ${lhs} − ${q} = ${missing}.`,
        };
      }
    } else {
      // a / b + c = d * e - [?]
      const b = randInt(4, 12);
      const q = randInt(3, 24);
      const a = b * q;
      const c = randInt(4, 38);
      const lhs = q + c;
      const d = randInt(5, 12);
      const e = randInt(5, 12);
      const rhsBase = d * e;
      const missing = rhsBase - lhs;
      if (missing >= 3 && missing <= 55) {
        const { options, correct_options } = buildOptions(
          String(missing),
          buildNumberDistractors(missing, 3)
        );
        return {
          topic_id: topic.id,
          topic_name: topic.topic_name,
          generator_key: topic.generator_key,
          instruction: "Find the number that makes both sides of the sum equal.",
          prompt: `${a} ÷ ${b} + ${c} = ${d} × ${e} − [?]`,
          show_alphabet: false,
          select_count: 1,
          options,
          correct_options,
          explanation: `Left side: ${a} ÷ ${b} + ${c} = ${q} + ${c} = ${lhs}. Right side: ${d} × ${e} = ${rhsBase}. So ${rhsBase} − ${lhs} = ${missing}.`,
        };
      }
    }
  }

  const { options, correct_options } = buildOptions("17", ["15", "16", "18", "19"]);
  return {
    topic_id: topic.id,
    topic_name: topic.topic_name,
    generator_key: topic.generator_key,
    instruction: "Find the number that makes both sides of the sum equal.",
    prompt: "59 + 27 − 13 = 7 × 8 + [?]",
    show_alphabet: false,
    select_count: 1,
    options,
    correct_options,
    explanation: "Left side: 73. Right side: 56. So 73 − 56 = 17.",
  };
}

// 4. Letter Series
function generateLetterSeries(topic: VerbalTopic): Omit<VerbalQuestion, "id"> {
  const mode = randInt(0, 3);
  const s1Start = randInt(0, 25);
  const s2Start = randInt(0, 25);
  let pairs: string[] = [];
  let explanation = "";

  if (mode === 0) {
    // Independent constant shifts
    const d1 = pick([-4, -3, -2, -1, 1, 2, 3, 4]);
    let d2 = pick([-4, -3, -2, -1, 1, 2, 3, 4]);
    if (d2 === d1) d2 = -d2;
    pairs = Array.from(
      { length: 5 },
      (_, i) => toLetter(s1Start + i * d1) + toLetter(s2Start + i * d2)
    );
    explanation = `First letters step by ${d1 > 0 ? `+${d1}` : d1}. Second letters step by ${d2 > 0 ? `+${d2}` : d2} (wrapping around A–Z). Next pair: ${pairs[4]}.`;
  } else if (mode === 1) {
    // One stays fixed, one jumps
    const d = pick([-4, -3, -2, 2, 3, 4]);
    const fixSecond = Math.random() < 0.5;
    pairs = Array.from({ length: 5 }, (_, i) =>
      fixSecond
        ? toLetter(s1Start + i * d) + toLetter(s2Start)
        : toLetter(s1Start) + toLetter(s2Start + i * d)
    );
    explanation = fixSecond
      ? `First letters step by ${d > 0 ? `+${d}` : d}, while the second letter stays ${toLetter(s2Start)}. Next pair: ${pairs[4]}.`
      : `First letter stays ${toLetter(s1Start)}, while the second letters step by ${d > 0 ? `+${d}` : d}. Next pair: ${pairs[4]}.`;
  } else if (mode === 2) {
    // One constant step, one growing step (+1, +2, +3, +4)
    const d1 = pick([-2, -1, 1, 2]);
    const sign = Math.random() < 0.5 ? 1 : -1;
    const offsets = [0, 1, 3, 6, 10];
    pairs = offsets.map((off, i) =>
      toLetter(s1Start + i * d1) + toLetter(s2Start + sign * off)
    );
    explanation = `First letters step by ${d1 > 0 ? `+${d1}` : d1}. Second letters jump by ${sign > 0 ? "+1, +2, +3, +4" : "−1, −2, −3, −4"}. Next pair: ${pairs[4]}.`;
  } else {
    // Paired repeats on second letter, +1 / -1 on first
    const d1 = pick([-1, 1]);
    const d2 = pick([-1, 1]);
    pairs = Array.from(
      { length: 5 },
      (_, i) =>
        toLetter(s1Start + i * d1) + toLetter(s2Start + Math.floor(i / 2) * d2)
    );
    explanation = `First letters move ${d1 > 0 ? "+1" : "−1"} each time. Second letters repeat twice before moving ${d2 > 0 ? "+1" : "−1"}. Next pair: ${pairs[4]}.`;
  }

  const answer = pairs[4];
  const a1 = ALPHABET.indexOf(answer[0]);
  const a2 = ALPHABET.indexOf(answer[1]);
  const distractors = [
    toLetter(a1 + 1) + toLetter(a2),
    toLetter(a1 - 1) + toLetter(a2),
    toLetter(a1) + toLetter(a2 + 1),
    toLetter(a1) + toLetter(a2 - 1),
    toLetter(a1 + 1) + toLetter(a2 - 1),
    toLetter(a1 - 1) + toLetter(a2 + 1),
    toLetter(a1 + 2) + toLetter(a2),
    toLetter(a1) + toLetter(a2 + 2),
  ];

  const { options, correct_options } = buildOptions(answer, shuffle(distractors));

  return {
    topic_id: topic.id,
    topic_name: topic.topic_name,
    generator_key: topic.generator_key,
    instruction:
      "Use the alphabet strip above to find the next pair of letters in the series.",
    prompt: `${pairs.slice(0, 4).join("   ")}   [?]`,
    show_alphabet: true,
    select_count: 1,
    options,
    correct_options,
    explanation,
  };
}

// 5. Letter Pair Analogies
function generateLetterPairAnalogies(
  topic: VerbalTopic
): Omit<VerbalQuestion, "id"> {
  const shiftPool = [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5];
  const s1 = pick(shiftPool);
  let s2 = pick(shiftPool);
  if (Math.abs(s1) === 1 && Math.abs(s2) === 1 && s1 === s2) s2 = -3;

  const a1 = randInt(0, 25);
  const a2 = randInt(0, 25);
  let c1 = randInt(0, 25);
  const c2 = randInt(0, 25);
  if (c1 === a1 && c2 === a2) c1 = mod26(c1 + 3);

  const p1 = toLetter(a1) + toLetter(a2);
  const p2 = toLetter(a1 + s1) + toLetter(a2 + s2);
  const p3 = toLetter(c1) + toLetter(c2);
  const ans1 = mod26(c1 + s1);
  const ans2 = mod26(c2 + s2);
  const answer = toLetter(ans1) + toLetter(ans2);

  const distractors = [
    toLetter(ans1 + 1) + toLetter(ans2),
    toLetter(ans1 - 1) + toLetter(ans2),
    toLetter(ans1) + toLetter(ans2 + 1),
    toLetter(ans1) + toLetter(ans2 - 1),
    toLetter(ans1 + 1) + toLetter(ans2 - 1),
    toLetter(ans2) + toLetter(ans1),
    toLetter(ans1 + 2) + toLetter(ans2),
  ];

  const { options, correct_options } = buildOptions(answer, shuffle(distractors));

  return {
    topic_id: topic.id,
    topic_name: topic.topic_name,
    generator_key: topic.generator_key,
    instruction:
      "Find the pair of letters that completes the sentence in the same way.",
    prompt: `${p1}  is to  ${p2}  as  ${p3}  is to  [?]`,
    show_alphabet: true,
    select_count: 1,
    options,
    correct_options,
    explanation: `First letter shifts ${s1 > 0 ? `+${s1}` : s1} (${p1[0]} → ${p2[0]}), so ${p3[0]} → ${answer[0]}. Second letter shifts ${s2 > 0 ? `+${s2}` : s2} (${p1[1]} → ${p2[1]}), so ${p3[1]} → ${answer[1]}.`,
  };
}

// 6. Word Cipher (Letter Code)
function generateWordCipher(topic: VerbalTopic): Omit<VerbalQuestion, "id"> {
  const clueWord = pick(FOUR_LETTER_WORDS);
  let targetWord = pick(FOUR_LETTER_WORDS);
  while (targetWord === clueWord) targetWord = pick(FOUR_LETTER_WORDS);

  const mode = randInt(0, 2);
  let shifts: number[] = [];
  let ruleLabel = "";

  if (mode === 0) {
    // Alternating +a, -b, +a, -b (classic GL VR3 style)
    const a = randInt(1, 4);
    const b = randInt(1, 4);
    const flip = Math.random() < 0.5;
    shifts = flip ? [-a, b, -a, b] : [a, -b, a, -b];
    ruleLabel = shifts.map((s) => (s > 0 ? `+${s}` : `${s}`)).join(", ");
  } else if (mode === 1) {
    // Uniform shift
    const k = pick([-4, -3, -2, -1, 1, 2, 3, 4]);
    shifts = [k, k, k, k];
    ruleLabel = k > 0 ? `+${k} on every letter` : `${k} on every letter`;
  } else {
    // Stepping +1, +2, +3, +4 (or reversed)
    const sign = Math.random() < 0.5 ? 1 : -1;
    shifts = [1 * sign, 2 * sign, 3 * sign, 4 * sign];
    ruleLabel = shifts.map((s) => (s > 0 ? `+${s}` : `${s}`)).join(", ");
  }

  const encode = (word: string) =>
    word
      .split("")
      .map((ch, i) => toLetter(ALPHABET.indexOf(ch) + shifts[i]))
      .join("");

  const clueCode = encode(clueWord);
  const targetCode = encode(targetWord);
  const isDecode = Math.random() < 0.45;

  const answer = isDecode ? targetWord : targetCode;
  const prompt = isDecode
    ? `If the code for ${clueWord} is ${clueCode}, what does ${targetCode} mean?`
    : `If the code for ${clueWord} is ${clueCode}, what is the code for ${targetWord}?`;

  const mutate = (w: string, idx: number, delta: number) =>
    w
      .split("")
      .map((ch, i) =>
        i === idx ? toLetter(ALPHABET.indexOf(ch) + delta) : ch
      )
      .join("");

  const distractors = [
    mutate(answer, 0, 1),
    mutate(answer, 1, -1),
    mutate(answer, 2, 1),
    mutate(answer, 3, -1),
    mutate(mutate(answer, 0, -1), 3, 1),
    mutate(answer, 1, 2),
    mutate(answer, 2, -2),
  ];

  const { options, correct_options } = buildOptions(answer, shuffle(distractors));

  return {
    topic_id: topic.id,
    topic_name: topic.topic_name,
    generator_key: topic.generator_key,
    instruction:
      "Work out the letter-shift code from the first word and apply it to answer the question.",
    prompt,
    show_alphabet: true,
    select_count: 1,
    options,
    correct_options,
    explanation: `From ${clueWord} → ${clueCode}, the letter shifts are ${ruleLabel}. ${
      isDecode
        ? `Reversing those shifts on ${targetCode} gives ${targetWord}.`
        : `Applying those shifts to ${targetWord} gives ${targetCode}.`
    }`,
  };
}

// 7. Word-Number Code Cracking (provably unique bijection solver)
function checkBijection(
  words: string[],
  codes: string[]
): Record<string, string> | null {
  const l2d: Record<string, string> = {};
  const d2l: Record<string, string> = {};
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const c = codes[i];
    for (let j = 0; j < w.length; j++) {
      const ch = w[j];
      const dg = c[j];
      if (l2d[ch] && l2d[ch] !== dg) return null;
      if (d2l[dg] && d2l[dg] !== ch) return null;
      l2d[ch] = dg;
      d2l[dg] = ch;
    }
  }
  return l2d;
}

function solveUniqueMapping(
  allWords: string[],
  shownCodes: string[]
): { l2d: Record<string, string>; codedWords: string[]; missingWord: string } | null {
  let found: {
    l2d: Record<string, string>;
    codedWords: string[];
    missingWord: string;
  } | null = null;
  let count = 0;

  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      if (j === i) continue;
      for (let k = 0; k < 4; k++) {
        if (k === i || k === j) continue;
        const subset = [allWords[i], allWords[j], allWords[k]];
        const map = checkBijection(subset, shownCodes);
        if (map) {
          count++;
          if (count > 1) return null;
          const missingIdx = 6 - i - j - k;
          found = {
            l2d: map,
            codedWords: subset,
            missingWord: allWords[missingIdx],
          };
        }
      }
    }
  }
  return count === 1 ? found : null;
}

function makeCodeDistractors(
  correctCode: string,
  allDigits: string[]
): string[] {
  const arr = correctCode.split("");
  const out = new Set<string>();
  out.add([arr[0], arr[2], arr[1], arr[3]].join(""));
  out.add([arr[1], arr[0], arr[2], arr[3]].join(""));
  out.add([arr[0], arr[1], arr[3], arr[2]].join(""));
  out.add([arr[3], arr[1], arr[2], arr[0]].join(""));

  for (let tries = 0; tries < 20 && out.size < 8; tries++) {
    const pos = randInt(0, 3);
    const replacement = pick(allDigits);
    if (replacement !== arr[pos]) {
      const next = [...arr];
      next[pos] = replacement;
      out.add(next.join(""));
    }
  }
  return Array.from(out).filter((c) => c !== correctCode);
}

function generateWordNumberCodes(
  topic: VerbalTopic
): Omit<VerbalQuestion, "id"> {
  const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

  for (let attempt = 0; attempt < 180; attempt++) {
    const seed = pick(FOUR_LETTER_WORDS);
    const pool = FOUR_LETTER_WORDS.filter((w) => {
      if (w === seed) return false;
      const shared = w.split("").filter((ch) => seed.includes(ch)).length;
      return shared >= 2;
    });
    if (pool.length < 3) continue;

    const chosen = [seed, ...shuffle(pool).slice(0, 3)];
    const uniqueLetters = Array.from(new Set(chosen.join("").split("")));
    if (uniqueLetters.length > 8) continue;

    const shuffledDigits = shuffle(digits);
    const fullMap: Record<string, string> = {};
    uniqueLetters.forEach((ch, idx) => {
      fullMap[ch] = shuffledDigits[idx];
    });

    const codedIndices = shuffle([0, 1, 2, 3]).slice(0, 3);
    const shownCodes = shuffle(
      codedIndices.map((idx) =>
        chosen[idx]
          .split("")
          .map((ch) => fullMap[ch])
          .join("")
      )
    );

    const solved = solveUniqueMapping(chosen, shownCodes);
    if (!solved) continue;

    const { l2d, codedWords, missingWord } = solved;
    const allChosenEncoded = missingWord.split("").every((ch) => Boolean(l2d[ch]));
    if (!allChosenEncoded) continue;

    const wantWordFromCode = Math.random() < 0.4;
    const chosenSet = new Set(chosen);
    const decodableExtras = wantWordFromCode
      ? FOUR_LETTER_WORDS.filter(
          (w) => !chosenSet.has(w) && w.split("").every((ch) => Boolean(l2d[ch]))
        )
      : [];

    const pairSummary = codedWords
      .map((w, i) => `${w} = ${shownCodes[i]}`)
      .join(", ");
    const keySummary = Object.keys(l2d)
      .sort()
      .map((ch) => `${ch}=${l2d[ch]}`)
      .join(", ");

    if (wantWordFromCode && decodableExtras.length > 0) {
      const targetWord = pick(decodableExtras);
      const targetCode = targetWord
        .split("")
        .map((ch) => l2d[ch])
        .join("");

      const similarWrong = FOUR_LETTER_WORDS.filter(
        (w) =>
          w !== targetWord &&
          w.split("").filter((ch) => targetWord.includes(ch)).length >= 2
      );
      const { options, correct_options } = buildOptions(
        targetWord,
        shuffle(similarWrong)
      );

      return {
        topic_id: topic.id,
        topic_name: topic.topic_name,
        generator_key: topic.generator_key,
        instruction:
          "Three of the four words are given in code (in scrambled order). Work out the letter-to-number key and answer the question.",
        prompt: `Words:  ${chosen.join("   ")}\nCodes:  ${shownCodes.join("   ")}\n\nFind the word that has the number code ${targetCode}.`,
        show_alphabet: false,
        select_count: 1,
        options,
        correct_options,
        explanation: `Matched codes: ${pairSummary}. Letter key: ${keySummary}. Decoding ${targetCode} gives ${targetWord}.`,
      };
    }

    const answerCode = missingWord
      .split("")
      .map((ch) => l2d[ch])
      .join("");
    const { options, correct_options } = buildOptions(
      answerCode,
      shuffle(makeCodeDistractors(answerCode, shuffledDigits.slice(0, 7)))
    );

    return {
      topic_id: topic.id,
      topic_name: topic.topic_name,
      generator_key: topic.generator_key,
      instruction:
        "Three of the four words are given in code (in scrambled order). Work out the letter-to-number key and answer the question.",
      prompt: `Words:  ${chosen.join("   ")}\nCodes:  ${shownCodes.join("   ")}\n\nFind the code for the word ${missingWord}.`,
      show_alphabet: false,
      select_count: 1,
      options,
      correct_options,
      explanation: `Matched codes: ${pairSummary}. Letter key: ${keySummary}. Therefore ${missingWord} = ${answerCode}.`,
    };
  }

  // Verified fallback
  const { options, correct_options } = buildOptions("1264", [
    "1234",
    "1624",
    "1246",
    "3264",
  ]);
  return {
    topic_id: topic.id,
    topic_name: topic.topic_name,
    generator_key: topic.generator_key,
    instruction:
      "Three of the four words are given in code (in scrambled order). Work out the letter-to-number key and answer the question.",
    prompt:
      "Words:  CAST   SEAT   STAR   CART\nCodes:  3426   1234   3524\n\nFind the code for the word CART.",
    show_alphabet: false,
    select_count: 1,
    options,
    correct_options,
    explanation:
      "Matched codes: CAST = 1234, SEAT = 3524, STAR = 3426. Letter key: A=2, C=1, E=5, R=6, S=3, T=4. Therefore CART = 1264.",
  };
}

export function generateDeterministicQuestion(
  topic: VerbalTopic
): Omit<VerbalQuestion, "id"> | null {
  switch (topic.generator_key) {
    case "number-series":
      return generateNumberSeries(topic);
    case "letters-for-numbers":
      return generateLettersForNumbers(topic);
    case "complete-the-sum":
      return generateCompleteTheSum(topic);
    case "letter-series":
      return generateLetterSeries(topic);
    case "letter-pair-analogies":
      return generateLetterPairAnalogies(topic);
    case "word-cipher":
      return generateWordCipher(topic);
    case "word-number-codes":
      return generateWordNumberCodes(topic);
    default:
      return null;
  }
}

export function allocateTopicSlots(
  topics: VerbalTopic[],
  totalCount: number
): VerbalTopic[] {
  if (topics.length === 0) return [];

  // Prioritize tricky topics first (wrong_count > 0), then mix fairly
  const tricky = shuffle(topics.filter((t) => (t.wrong_count || 0) > 0)).sort(
    (a, b) => (b.wrong_count || 0) - (a.wrong_count || 0)
  );
  const rest = shuffle(topics.filter((t) => (t.wrong_count || 0) <= 0));
  const ordered = [...tricky, ...rest];

  const slots: VerbalTopic[] = [];

  if (ordered.length >= totalCount) {
    return shuffle(ordered.slice(0, totalCount));
  }

  // Give every selected topic at least 1 question
  for (const t of ordered) slots.push(t);

  // Fill remaining slots with extra weight on tricky topics
  const weightedBag: VerbalTopic[] = [];
  for (const t of ordered) {
    const copies = 1 + Math.min(3, Math.max(0, t.wrong_count || 0));
    for (let i = 0; i < copies; i++) weightedBag.push(t);
  }

  while (slots.length < totalCount) {
    slots.push(pick(weightedBag));
  }

  return shuffle(slots);
}