/**
 * HGVS c. 記法（コーディングDNA参照配列）のパーサ。
 * 対応するバリアント型: substitution / deletion / duplication / insertion / delins / inversion / identity
 */

export type CRegion = 'utr5' | 'cds' | 'utr3';

/** c. 座標 1 つ分。base は記載どおりの数値（5'UTR は負値、3'UTR は *n の n）、offset はイントロン位置。 */
export interface CPosition {
  region: CRegion;
  base: number;
  /** イントロン内の位置。"+?" / "-?"（距離が不明）のときは ±1 とし、offsetUnknown を立てる */
  offset: number;
  offsetUnknown?: boolean;
  raw: string;
}

export type VariantKind =
  | 'substitution'
  | 'deletion'
  | 'duplication'
  | 'insertion'
  | 'delins'
  | 'inversion'
  | 'identity';

export interface ParsedVariant {
  kind: VariantKind;
  start: CPosition;
  end: CPosition;
  /** substitution の参照塩基、または del/delins で明示された欠失塩基 */
  ref?: string;
  /** substitution / insertion / delins で挿入される塩基 */
  alt?: string;
  /** 入力から復元した正規化表記 */
  normalized: string;
  /** 入力に含まれていた参照配列アクセッション（例: NM_007294.4） */
  accessionHint?: string;
  /** 入力に含まれていた遺伝子名（例: BRCA1） */
  geneHint?: string;
  /**
   * エクソン番号で指定された欠失・重複（例: exon3-5del）。
   * start / end は仮の値で、参照配列を取得したあとエクソンの位置に置き換える。
   */
  exonRange?: { first: number; last: number };
  /** ブレークポイントが不確定（"?" や "(212+1_213-1)" の形）で指定された */
  uncertain?: boolean;
}

export class HgvsError extends Error {}

const POS_RE = /^(\*?)(-?\d+)([+-](?:\d+|\?))?/;

function parsePosition(text: string): { pos: CPosition; rest: string } {
  const m = POS_RE.exec(text);
  if (!m) {
    throw new HgvsError(`位置の記載を解釈できません: "${text}"`);
  }
  const [full, star, baseStr, offsetStr] = m;
  const base = parseInt(baseStr, 10);
  if (star === '*' && base <= 0) {
    throw new HgvsError(`3'UTR の位置 (*n) は正の数で指定してください: "${full}"`);
  }
  if (star !== '*' && base === 0) {
    throw new HgvsError('c.0 という位置は存在しません（CDS は c.1 から始まります）。');
  }
  const region: CRegion = star === '*' ? 'utr3' : base < 0 ? 'utr5' : 'cds';
  const offsetUnknown = offsetStr?.endsWith('?') ?? false;
  return {
    pos: {
      region,
      base,
      offset: !offsetStr ? 0 : offsetUnknown ? (offsetStr[0] === '-' ? -1 : 1) : parseInt(offsetStr, 10),
      ...(offsetUnknown ? { offsetUnknown: true } : {}),
      raw: full,
    },
    rest: text.slice(full.length),
  };
}

export function formatPosition(p: CPosition): string {
  const head = p.region === 'utr3' ? `*${p.base}` : `${p.base}`;
  const tail =
    p.offset === 0
      ? ''
      : p.offsetUnknown
        ? p.offset > 0
          ? '+?'
          : '-?'
        : p.offset > 0
          ? `+${p.offset}`
          : `${p.offset}`;
  return head + tail;
}

function samePosition(a: CPosition, b: CPosition): boolean {
  return (
    a.region === b.region &&
    a.base === b.base &&
    a.offset === b.offset &&
    !!a.offsetUnknown === !!b.offsetUnknown
  );
}

/**
 * 不確定な範囲 "(212+1_213-1)" / "(?_-245)" / "(*100_?)" を読む。
 * 欠失・重複の内側（変化した領域に近い側）の位置を返す: 開始側なら後ろ、終了側なら前の位置。
 */
function parseUncertain(text: string, side: 'start' | 'end'): { pos: CPosition; rest: string } | null {
  if (!text.startsWith('(')) return null;
  const close = text.indexOf(')');
  if (close < 0) throw new HgvsError(`括弧が閉じていません: "${text}"`);
  const inner = text.slice(1, close);
  const parts = inner.split('_');
  if (parts.length !== 2) {
    throw new HgvsError(`不確定な位置は "(212+1_213-1)" の形で指定してください: "(${inner})"`);
  }
  const pick = side === 'start' ? parts[1] : parts[0];
  if (pick === '?') {
    throw new HgvsError(`不確定な位置 "(${inner})" の${side === 'start' ? '後ろ' : '前'}側には位置を指定してください。`);
  }
  for (const p of parts) {
    if (p === '?') continue;
    const { rest } = parsePosition(p);
    if (rest) throw new HgvsError(`位置の記載を解釈できません: "${p}"`);
  }
  const { pos } = parsePosition(pick);
  // 括弧の範囲のどこかにブレークポイントがある（イントロン内なら距離は不明）
  return { pos: pos.offset !== 0 ? { ...pos, offsetUnknown: true } : pos, rest: text.slice(close + 1) };
}

/** エクソン番号での指定: exon3del / exon3-5del / ex3_5dup / エクソン3-5欠失 */
const EXON_RE = /^(?:exons?|ex|エクソン)(\d+)(?:[-_~〜–](?:exon|ex|エクソン)?(\d+))?(del|dup|欠失|重複)$/i;

function assertBases(seq: string, label: string): string {
  const up = seq.toUpperCase();
  if (!/^[ACGTU]+$/.test(up)) {
    throw new HgvsError(`${label}に塩基 (A/C/G/T) 以外の文字が含まれています: "${seq}"`);
  }
  return up.replace(/U/g, 'T');
}

/**
 * HGVS c. 記法を解析する。
 * "NM_007294.4(BRCA1):c.68_69del" のような接頭辞付きの記載も受け付ける。
 */
export function parseHgvsC(input: string): ParsedVariant {
  let text = input.trim().replace(/\s+/g, '');
  if (!text) throw new HgvsError('バリアントを入力してください。');

  let accessionHint: string | undefined;
  let geneHint: string | undefined;

  // 接頭辞 "NM_007294.4(BRCA1):" / "NM_007294.4:" を取り除く
  const prefix = /^([A-Z]{2}_[\d.]+)?(?:\(([A-Za-z0-9_.-]+)\))?:/.exec(text);
  if (prefix) {
    accessionHint = prefix[1];
    geneHint = prefix[2];
    text = text.slice(prefix[0].length);
  }

  const typeMatch = /^([cgmnrp])\./i.exec(text);
  if (typeMatch) {
    const t = typeMatch[1].toLowerCase();
    if (t !== 'c') {
      const names: Record<string, string> = {
        g: 'ゲノム座標 (g.)',
        m: 'ミトコンドリア座標 (m.)',
        n: '非コードRNA座標 (n.)',
        r: 'RNA座標 (r.)',
        p: 'タンパク質座標 (p.)',
      };
      throw new HgvsError(
        `${names[t]} は未対応です。コーディングDNA参照配列の記法 (c.) で入力してください。`,
      );
    }
    text = text.slice(typeMatch[0].length);
  }

  const exonMatch = typeMatch ? null : EXON_RE.exec(text);
  if (exonMatch) {
    const first = parseInt(exonMatch[1], 10);
    const last = exonMatch[2] ? parseInt(exonMatch[2], 10) : first;
    if (first < 1 || last < 1) throw new HgvsError('エクソン番号は 1 以上で指定してください。');
    if (last < first) {
      throw new HgvsError(`エクソンの範囲は小さい番号から指定してください（例: exon${last}-${first}del）。`);
    }
    const kind = /del|欠失/i.test(exonMatch[3]) ? 'deletion' : 'duplication';
    const placeholder: CPosition = { region: 'cds', base: 1, offset: 0, raw: '' };
    const range = first === last ? `${first}` : `${first}-${last}`;
    return {
      kind,
      start: placeholder,
      end: placeholder,
      normalized: `exon${range}${kind === 'deletion' ? 'del' : 'dup'}`,
      accessionHint,
      geneHint,
      exonRange: { first, last },
      uncertain: true,
    };
  }

  const startU = parseUncertain(text, 'start');
  const { pos: start, rest } = startU ?? parsePosition(text);
  let end = start;
  let body = rest;
  let uncertain = !!startU || !!start.offsetUnknown;

  if (body.startsWith('_')) {
    const endU = parseUncertain(body.slice(1), 'end');
    const parsed = endU ?? parsePosition(body.slice(1));
    end = parsed.pos;
    body = parsed.rest;
    uncertain ||= !!endU || !!end.offsetUnknown;
  }

  const normalizedRange =
    samePosition(start, end) ? formatPosition(start) : `${formatPosition(start)}_${formatPosition(end)}`;

  const build = (
    kind: VariantKind,
    suffix: string,
    extra: Partial<ParsedVariant> = {},
  ): ParsedVariant => ({
    kind,
    start,
    end,
    normalized: `c.${normalizedRange}${suffix}`,
    accessionHint,
    geneHint,
    ...(uncertain ? { uncertain: true } : {}),
    ...extra,
  });

  // 不確定な位置は、エクソン単位の欠失・重複の記載にだけ使う
  if (uncertain && !/^(del|dup)/.test(body)) {
    throw new HgvsError(
      '不確定な位置（"?" や括弧）は、エクソン単位の欠失・重複（例: c.213-?_317+?del）でのみ指定できます。',
    );
  }

  // 置換: 68A>T
  const sub = /^([ACGTUacgtu])>([ACGTUacgtu])$/.exec(body);
  if (sub) {
    if (!samePosition(start, end)) {
      throw new HgvsError('置換 (>) は 1 塩基の位置のみ指定できます。範囲指定には delins を使用してください。');
    }
    const ref = assertBases(sub[1], '参照塩基');
    const alt = assertBases(sub[2], '置換後の塩基');
    if (ref === alt) throw new HgvsError('参照塩基と置換後の塩基が同一です。');
    return build('substitution', `${ref}>${alt}`, { ref, alt });
  }

  // delins: 68_70delinsTT / 68delAGinsTT
  const delins = /^del([ACGTUacgtu]*|\d*)ins([ACGTUacgtu]+)$/.exec(body);
  if (delins) {
    const ref = /^[ACGTUacgtu]+$/.test(delins[1]) ? assertBases(delins[1], '欠失塩基') : undefined;
    const alt = assertBases(delins[2], '挿入塩基');
    return build('delins', `delins${alt}`, { ref, alt });
  }

  // 欠失: 68del / 68delA / 68_69delAG / 68_70del3
  const del = /^del([ACGTUacgtu]*|\d*)$/.exec(body);
  if (del) {
    const ref = /^[ACGTUacgtu]+$/.test(del[1]) ? assertBases(del[1], '欠失塩基') : undefined;
    return build('deletion', 'del', { ref });
  }

  // 重複: 68dup / 68_69dup / 68dupA
  const dup = /^dup([ACGTUacgtu]*|\d*)$/.exec(body);
  if (dup) {
    const ref = /^[ACGTUacgtu]+$/.test(dup[1]) ? assertBases(dup[1], '重複塩基') : undefined;
    return build('duplication', 'dup', { ref });
  }

  // 挿入: 68_69insATG
  const ins = /^ins([ACGTUacgtu]+)$/.exec(body);
  if (ins) {
    if (samePosition(start, end)) {
      throw new HgvsError(
        '挿入 (ins) は挿入部位を挟む 2 つの位置で指定してください（例: c.68_69insATG）。',
      );
    }
    const alt = assertBases(ins[1], '挿入塩基');
    return build('insertion', `ins${alt}`, { alt });
  }

  // 逆位: 68_70inv
  if (/^inv([ACGTUacgtu]*|\d*)$/.test(body)) {
    if (samePosition(start, end)) {
      throw new HgvsError('逆位 (inv) は 2 塩基以上の範囲で指定してください（例: c.68_70inv）。');
    }
    return build('inversion', 'inv');
  }

  // 変化なし: 68=
  if (body === '=') {
    return build('identity', '=');
  }

  throw new HgvsError(
    `バリアントの記載 "${body || '(なし)'}" を解釈できません。` +
      ' 対応形式: c.76A>T, c.76del, c.76_78del, c.76dup, c.76_77insG, c.76_78delinsAC, c.76_78inv',
  );
}
