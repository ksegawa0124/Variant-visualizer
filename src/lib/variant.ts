/** 参照配列にバリアントを適用し、DNA / アミノ酸レベルの変化を求める */

import { aa3, translate, reverseComplement } from './codon';
import type { TranscriptRecord } from './genbank';
import { formatPosition, type CPosition, type ParsedVariant } from './hgvs';

export type Consequence =
  | 'no_change'
  | 'synonymous'
  | 'missense'
  | 'nonsense'
  | 'frameshift'
  | 'inframe_deletion'
  | 'inframe_insertion'
  | 'inframe_duplication'
  | 'inframe_delins'
  | 'start_loss'
  | 'stop_loss'
  | 'utr5'
  | 'utr3'
  | 'splice_site'
  | 'intronic';

export interface ConsequenceStyle {
  label: string;
  short: string;
  severity: 'high' | 'moderate' | 'low' | 'unknown';
}

export const CONSEQUENCE_INFO: Record<Consequence, ConsequenceStyle> = {
  no_change: { label: '変化なし', short: 'no change', severity: 'low' },
  synonymous: { label: '同義置換 (silent)', short: 'synonymous', severity: 'low' },
  missense: { label: 'ミスセンスバリアント', short: 'missense', severity: 'moderate' },
  nonsense: { label: 'ナンセンスバリアント（終止コドン獲得）', short: 'nonsense', severity: 'high' },
  frameshift: { label: 'フレームシフトバリアント', short: 'frameshift', severity: 'high' },
  inframe_deletion: { label: 'インフレーム欠失', short: 'inframe deletion', severity: 'moderate' },
  inframe_insertion: { label: 'インフレーム挿入', short: 'inframe insertion', severity: 'moderate' },
  inframe_duplication: { label: 'インフレーム重複', short: 'inframe duplication', severity: 'moderate' },
  inframe_delins: { label: 'インフレーム欠失挿入', short: 'inframe delins', severity: 'moderate' },
  start_loss: { label: '開始コドンの消失', short: 'start lost', severity: 'high' },
  stop_loss: { label: '終止コドンの消失（読み過ごし）', short: 'stop lost', severity: 'high' },
  utr5: { label: '5′UTR バリアント', short: "5'UTR", severity: 'unknown' },
  utr3: { label: '3′UTR バリアント', short: "3'UTR", severity: 'unknown' },
  splice_site: { label: 'スプライス部位バリアント', short: 'splice site', severity: 'high' },
  intronic: { label: 'イントロン内バリアント', short: 'intronic', severity: 'unknown' },
};

export interface VariantAnalysis {
  transcript: TranscriptRecord;
  parsed: ParsedVariant;
  /** 表示用の完全な HGVS.c 記載 */
  hgvsC: string;
  /** 転写産物上の 0-based 変更開始位置 */
  changeIndex: number;
  refBases: string;
  altBases: string;
  /** 変化した転写産物の全長配列 */
  altSequence: string;
  /** 変化した配列での CDS 開始位置（1-based, altSequence 上） */
  altCdsStart: number;
  refCds: string;
  altCds: string;
  /** 参照タンパク質（終止コドンを * として含む） */
  refProtein: string;
  /** アミノ酸配列が変化したタンパク質（終止コドンに達した場合は末尾が *） */
  altProtein: string;
  altHasStop: boolean;
  consequence: Consequence;
  hgvsP: string;
  /** 最初にアミノ酸が変化する位置（1-based）。影響がない場合は null */
  proteinChangeStart: number | null;
  /** タンパク質配列を算出できたか（イントロンバリアントなどでは false） */
  proteinComputed: boolean;
  /** バリアントが影響する最初のコドン番号（1-based, CDS 内のとき） */
  codonNumber: number | null;
  exonNumber: number | null;
  description: string;
  notes: string[];
  /** エクソン単位の欠失・重複のとき、その内容と読み枠の判定 */
  exonLevel?: ExonLevelChange;
}

/**
 * エクソン単位の欠失・重複が読み枠に与える影響
 *   in_frame     … 変化する塩基数が 3 の倍数（読み枠が保たれる）
 *   out_of_frame … 3 の倍数でない（下流の読み枠がずれる）
 *   utr          … CDS に影響しない（UTR のみ、または終止コドンより下流への重複）
 *   start_codon  … 開始コドンを含む欠失（読み枠の判定の対象外）
 *   stop_codon   … 終止コドンを含む欠失（読み枠の判定の対象外）
 *   undetermined … 先頭・最終エクソンの重複（重複したコピーが mRNA に含まれるか分からない）
 */
export type ExonFrame = 'in_frame' | 'out_of_frame' | 'utr' | 'start_codon' | 'stop_codon' | 'undetermined';

export const EXON_FRAME_INFO: Record<
  ExonFrame,
  { label: string; short: string; severity: ConsequenceStyle['severity'] }
> = {
  in_frame: { label: 'In-frame（読み枠は保たれる）', short: 'In-frame', severity: 'moderate' },
  out_of_frame: { label: 'Out-of-frame（読み枠がずれる）', short: 'Out-of-frame', severity: 'high' },
  utr: { label: '読み枠に影響しない（CDS 外）', short: '読み枠に影響なし', severity: 'low' },
  start_codon: { label: '判定の対象外（開始コドンを含む）', short: '判定対象外（開始コドン）', severity: 'high' },
  stop_codon: { label: '判定の対象外（終止コドンを含む）', short: '判定対象外（終止コドン）', severity: 'high' },
  undetermined: { label: '判定できない（先頭・最終エクソンの重複）', short: '判定できない', severity: 'unknown' },
};

export interface ExonSpan {
  /** 参照配列のエクソン番号 */
  number: number;
  /** 転写産物上の 1-based 開始・終了 */
  start: number;
  end: number;
  /** c. 記法の開始・終了（例: "213", "317"） */
  cStart: string;
  cEnd: string;
  length: number;
  /** CDS に含まれる塩基数 */
  codingLength: number;
}

export interface ExonLevelChange {
  kind: 'deletion' | 'duplication';
  exons: ExonSpan[];
  /** 欠失・重複するエクソンの合計塩基数（mRNA 上） */
  length: number;
  codingLength: number;
  frame: ExonFrame;
  /** 先頭エクソン（転写開始点）を含む */
  includesFirstExon: boolean;
  /** 最終エクソン（転写産物の 3′ 末端）を含む */
  includesLastExon: boolean;
  /** 転写産物のエクソンの数 */
  exonTotal: number;
  /**
   * ゲノム座標を求めるための両端。アンカー（エクソン上の塩基）とイントロン方向のオフセット。
   * unknown はブレークポイントの位置が不確定（アンカーはエクソンの端）であることを示す。
   */
  breakpoints: [ExonBreakpoint, ExonBreakpoint];
}

export interface ExonBreakpoint {
  /** アンカーの c. 位置（例: "6439"） */
  c: string;
  /** アンカーの参照塩基 */
  base: string;
  /** イントロン方向のオフセット（転写の向き。負なら上流） */
  offset: number;
  unknown: boolean;
}

export class VariantError extends Error {}

/** c. 座標 → 転写産物上の 0-based インデックス（エクソン内の位置のみ） */
export function cPositionToIndex(pos: CPosition, tx: TranscriptRecord): number {
  if (pos.offset !== 0) {
    throw new VariantError('イントロン位置は転写産物配列に対応付けられません。');
  }
  let index: number;
  if (pos.region === 'cds') index = tx.cdsStart - 1 + (pos.base - 1);
  else if (pos.region === 'utr5') index = tx.cdsStart - 1 + pos.base;
  else index = tx.cdsEnd + pos.base - 1;

  if (index < 0 || index >= tx.sequence.length) {
    const cdsLen = tx.cdsEnd - tx.cdsStart + 1;
    throw new VariantError(
      `位置 c.${formatPosition(pos)} は参照配列 ${tx.accession} の範囲外です` +
        `（全長 ${tx.sequence.length} bp / CDS は c.1〜c.${cdsLen}）。`,
    );
  }
  return index;
}

function exonNumberAt(index1: number, tx: TranscriptRecord): number | null {
  const i = tx.exons.findIndex((e) => index1 >= e.start && index1 <= e.end);
  if (i < 0) return null;
  const numbered = tx.exons[i].number;
  const parsed = numbered ? parseInt(numbered, 10) : NaN;
  return Number.isFinite(parsed) ? parsed : i + 1;
}

/** 欠失・重複を HGVS の 3′ ルールに従って最も 3′ 側へ寄せる */
function shift3prime(seq: string, start: number, length: number): number {
  let s = start;
  while (s + length < seq.length && seq[s] === seq[s + length]) s += 1;
  return s;
}

interface ProteinChange {
  consequence: Consequence;
  hgvsP: string;
  position: number | null;
}

function terLabel(altProtein: string, from: number, hasStop: boolean): string {
  if (!hasStop) return 'Ter?';
  const stopIdx = altProtein.indexOf('*', from);
  if (stopIdx < 0) return 'Ter?';
  return `Ter${stopIdx - from + 1}`;
}

function aa3str(seq: string): string {
  return seq.split('').map(aa3).join('');
}

function describeProteinChange(
  refP: string,
  altP: string,
  altHasStop: boolean,
  frameshift: boolean,
  startCodonAffected: boolean,
  /** 読み枠が保たれる場合に想定されるアミノ酸数の増減（塩基の増減 / 3） */
  expectedAaDelta: number,
): ProteinChange {
  if (startCodonAffected) {
    return { consequence: 'start_loss', hgvsP: 'p.(Met1?)', position: 1 };
  }
  if (refP === altP) {
    return { consequence: 'synonymous', hgvsP: 'p.(=)', position: null };
  }

  let p = 0;
  while (p < refP.length && p < altP.length && refP[p] === altP[p]) p += 1;
  const posNum = p + 1;
  const refAa = refP[p] ?? '';
  const altAa = altP[p] ?? '';

  if (frameshift) {
    if (altAa === '*') {
      return { consequence: 'nonsense', hgvsP: `p.(${aa3(refAa)}${posNum}Ter)`, position: posNum };
    }
    return {
      consequence: 'frameshift',
      hgvsP: `p.(${aa3(refAa)}${posNum}${aa3(altAa)}fs${terLabel(altP, p, altHasStop)})`,
      position: posNum,
    };
  }

  // 参照側の終止コドンが失われた場合（読み過ごし）
  if (refAa === '*') {
    return {
      consequence: 'stop_loss',
      hgvsP: `p.(Ter${posNum}${aa3(altAa)}ext${terLabel(altP, p, altHasStop)})`,
      position: posNum,
    };
  }

  // 本来の終止コドンより手前に終止コドンが出現した場合。
  // 「アミノ酸数の実際の増減が、読み枠から想定される増減と異なる」ことで判定する
  // （終止コドン直前のインフレーム欠失を誤ってナンセンスと判定しないため）。
  if (altP.length - refP.length !== expectedAaDelta) {
    if (altAa === '*') {
      return { consequence: 'nonsense', hgvsP: `p.(${aa3(refAa)}${posNum}Ter)`, position: posNum };
    }
    const stopIdx = altP.indexOf('*', p);
    const altSeg = stopIdx >= 0 ? altP.slice(p, stopIdx + 1) : altP.slice(p);
    return {
      consequence: 'nonsense',
      hgvsP: `p.(${aa3(refAa)}${posNum}delins${aa3str(altSeg)})`,
      position: posNum,
    };
  }

  // インフレームの挿入・欠失・置換
  let s = 0;
  while (
    s < refP.length - p &&
    s < altP.length - p &&
    refP[refP.length - 1 - s] === altP[altP.length - 1 - s]
  ) {
    s += 1;
  }
  let refSeg = refP.slice(p, refP.length - s);
  const altSeg = altP.slice(p, altP.length - s);

  if (refSeg.length === 1 && altSeg.length === 1) {
    return {
      consequence: 'missense',
      hgvsP: `p.(${aa3(refSeg)}${posNum}${aa3(altSeg)})`,
      position: posNum,
    };
  }

  if (altSeg.length === 0) {
    const shifted = shift3prime(refP, p, refSeg.length);
    refSeg = refP.slice(shifted, shifted + refSeg.length);
    const from = shifted + 1;
    const to = shifted + refSeg.length;
    const label =
      refSeg.length === 1
        ? `${aa3(refSeg[0])}${from}`
        : `${aa3(refSeg[0])}${from}_${aa3(refSeg[refSeg.length - 1])}${to}`;
    return { consequence: 'inframe_deletion', hgvsP: `p.(${label}del)`, position: from };
  }

  if (refSeg.length === 0) {
    const before = refP.slice(Math.max(0, p - altSeg.length), p);
    if (before === altSeg) {
      const from = p - altSeg.length + 1;
      const to = p;
      const label =
        altSeg.length === 1
          ? `${aa3(altSeg[0])}${from}`
          : `${aa3(altSeg[0])}${from}_${aa3(altSeg[altSeg.length - 1])}${to}`;
      return { consequence: 'inframe_duplication', hgvsP: `p.(${label}dup)`, position: from };
    }
    return {
      consequence: 'inframe_insertion',
      hgvsP: `p.(${aa3(refP[p - 1])}${p}_${aa3(refP[p])}${p + 1}ins${aa3str(altSeg)})`,
      position: p,
    };
  }

  const to = p + refSeg.length;
  const label =
    refSeg.length === 1
      ? `${aa3(refSeg[0])}${posNum}`
      : `${aa3(refSeg[0])}${posNum}_${aa3(refSeg[refSeg.length - 1])}${to}`;
  return {
    consequence: 'inframe_delins',
    hgvsP: `p.(${label}delins${aa3str(altSeg)})`,
    position: posNum,
  };
}

/** バリアント型を日本語の一文で説明する */
function buildDescription(a: Omit<VariantAnalysis, 'description'>): string {
  const info = CONSEQUENCE_INFO[a.consequence];
  const gene = a.transcript.gene;
  const pos = a.proteinChangeStart;
  const refAa = pos ? a.refProtein[pos - 1] : '';
  const altAa = pos ? a.altProtein[pos - 1] : '';
  const jaAa = (x: string) => `${aa3(x)}`;

  switch (a.consequence) {
    case 'missense':
      return (
        `${gene} タンパク質の ${pos} 番目のアミノ酸が ${jaAa(refAa)}（${refAa}）から ` +
        `${jaAa(altAa)}（${altAa}）に置き換わる${info.label}です。アミノ酸配列の長さは変わりません。`
      );
    case 'synonymous':
      return (
        `塩基は置換されますが、コドンの意味が変わらないためアミノ酸配列は参照配列と完全に一致します（${info.label}）。`
      );
    case 'nonsense': {
      const at = pos ?? 1;
      const lost = a.refProtein.replace(/\*$/, '').length - at + 1;
      return (
        `${at} 番目のコドンが終止コドン (Ter) に変わる${info.label}です。` +
        `タンパク質は ${at - 1} アミノ酸で途切れ、参照タンパク質より約 ${lost} アミノ酸短くなります。`
      );
    }
    case 'frameshift': {
      const stopAt = a.altHasStop ? a.altProtein.indexOf('*', (pos ?? 1) - 1) + 1 : null;
      const tail = stopAt
        ? `${stopAt - (pos ?? 1) + 1} アミノ酸下流の ${stopAt} 番目に新たな終止コドンが出現します`
        : '転写産物の末端まで終止コドンが現れません';
      return (
        `塩基数が 3 の倍数でない変化のため、${pos} 番目のコドン以降の読み枠がずれる${info.label}です。` +
        `以降のアミノ酸配列は参照配列と全く異なり、${tail}。`
      );
    }
    case 'inframe_deletion':
      return (
        `読み枠を保ったままアミノ酸が欠失する${info.label}です。` +
        `タンパク質の長さは ${a.refProtein.replace(/\*$/, '').length} → ` +
        `${a.altProtein.replace(/\*$/, '').length} アミノ酸になります。`
      );
    case 'inframe_insertion':
    case 'inframe_duplication':
      return (
        `読み枠を保ったままアミノ酸が挿入される${info.label}です。` +
        `タンパク質の長さは ${a.refProtein.replace(/\*$/, '').length} → ` +
        `${a.altProtein.replace(/\*$/, '').length} アミノ酸になります。`
      );
    case 'inframe_delins':
      return `読み枠を保ったままアミノ酸が置き換わる${info.label}です。`;
    case 'start_loss':
      return (
        `開始コドン (ATG) が変化する${info.label}です。` +
        '通常の翻訳開始が妨げられるため、タンパク質産物への影響は本ツールでは予測できません。'
      );
    case 'stop_loss': {
      const ext = a.altProtein.replace(/\*$/, '').length - a.refProtein.replace(/\*$/, '').length;
      return (
        `本来の終止コドンが失われる${info.label}です。翻訳が 3′ 側へ読み過ごされ、` +
        (a.altHasStop
          ? `約 ${ext} アミノ酸長いタンパク質が生じると予測されます。`
          : '転写産物の末端まで終止コドンが現れません。')
      );
    }
    case 'utr5':
      return (
        '開始コドンより上流（5′非翻訳領域）のバリアントです。' +
        'アミノ酸配列そのものは変化しませんが、翻訳効率などに影響する可能性があります。'
      );
    case 'utr3':
      return (
        '終止コドンより下流（3′非翻訳領域）のバリアントです。' +
        'アミノ酸配列そのものは変化しませんが、mRNA の安定性などに影響する可能性があります。'
      );
    case 'splice_site':
      return (
        'エクソン／イントロン境界の保存されたスプライス部位に位置するバリアントです。' +
        '正常なスプライシングが損なわれる可能性がありますが、実際のアミノ酸配列への影響は転写産物の解析が必要です。'
      );
    case 'intronic':
      return (
        'イントロン内に位置するバリアントです。転写産物（mRNA）の配列には含まれないため、' +
        '本ツールではアミノ酸配列への影響を予測できません。'
      );
    default:
      return '参照配列との違いは検出されませんでした。';
  }
}

/** イントロン内バリアントの解析（配列は変更せず、位置情報のみ返す） */
function analyzeIntronic(tx: TranscriptRecord, parsed: ParsedVariant, hgvsC: string): VariantAnalysis {
  const pos = parsed.start.offset !== 0 ? parsed.start : parsed.end;
  const anchorIndex = cPositionToIndex({ ...pos, offset: 0 }, tx);
  const anchor1 = anchorIndex + 1;
  const exonNumber = exonNumberAt(anchor1, tx);
  const distance = Math.abs(pos.offset);
  const isCanonical = distance <= 2;
  const notes: string[] = [];

  const exon = tx.exons.find((e) => anchor1 >= e.start && anchor1 <= e.end);
  if (exon) {
    if (pos.offset > 0 && anchor1 !== exon.end) {
      notes.push(
        `c.${formatPosition({ ...pos, offset: 0 })} はエクソン ${exonNumber} の末端ではありません。` +
          'イントロン位置の記載を確認してください。',
      );
    }
    if (pos.offset < 0 && anchor1 !== exon.start) {
      notes.push(
        `c.${formatPosition({ ...pos, offset: 0 })} はエクソン ${exonNumber} の先頭ではありません。` +
          'イントロン位置の記載を確認してください。',
      );
    }
  }
  notes.push(
    isCanonical
      ? `エクソン境界から ${distance} 塩基のイントロン内（保存されたスプライス部位 ±1〜2）に位置します。`
      : `エクソン境界から ${distance} 塩基離れたイントロン内に位置します。`,
  );

  const refCds = tx.sequence.slice(tx.cdsStart - 1, tx.cdsEnd);
  const refProtein = translate(refCds);
  const consequence: Consequence = isCanonical ? 'splice_site' : 'intronic';

  const base: Omit<VariantAnalysis, 'description'> = {
    transcript: tx,
    parsed,
    hgvsC,
    changeIndex: anchorIndex,
    refBases: '',
    altBases: '',
    altSequence: tx.sequence,
    altCdsStart: tx.cdsStart,
    refCds,
    altCds: refCds,
    refProtein,
    altProtein: refProtein,
    altHasStop: refProtein.endsWith('*'),
    consequence,
    hgvsP: 'p.(?)',
    proteinChangeStart: null,
    proteinComputed: false,
    codonNumber: pos.region === 'cds' ? Math.ceil(pos.base / 3) : null,
    exonNumber,
    notes,
  };
  return { ...base, description: buildDescription(base) };
}

/** バリアントを参照配列に適用し、DNA / タンパク質レベルの結果をまとめる */
export function analyzeVariant(tx: TranscriptRecord, parsed: ParsedVariant): VariantAnalysis {
  // エクソン単位の欠失・重複（エクソン番号での指定、またはイントロンにブレークポイントがある範囲）
  const exons = resolveExonRange(tx, parsed);
  if (exons) return analyzeExonLevel(tx, parsed, exons.first, exons.last);
  if (parsed.uncertain) {
    throw new VariantError(
      '不確定な位置（"?" や括弧）を含む記載は、エクソン全体を含む欠失・重複として解釈できる場合にのみ対応しています。' +
        ' ブレークポイントがエクソン境界の外側（イントロン）にあるか確認してください。',
    );
  }

  const hgvsC = `${tx.accession}(${tx.gene}):${parsed.normalized}`;
  if (parsed.start.offset !== 0 || parsed.end.offset !== 0) {
    return analyzeIntronic(tx, parsed, hgvsC);
  }

  const startIdx = cPositionToIndex(parsed.start, tx);
  const endIdx = cPositionToIndex(parsed.end, tx);
  if (endIdx < startIdx) {
    throw new VariantError('範囲の終了位置が開始位置より前になっています。');
  }
  return analyzeRange(tx, parsed, hgvsC, startIdx, endIdx);
}

/** 転写産物上の範囲（0-based・両端を含む）にバリアントを適用する */
function analyzeRange(
  tx: TranscriptRecord,
  parsed: ParsedVariant,
  hgvsC: string,
  startIdx: number,
  endIdx: number,
  exonLevel?: ExonLevelChange,
): VariantAnalysis {
  const notes: string[] = [];
  const seq = tx.sequence;
  let changeIndex = startIdx;
  let refBases = '';
  let altBases = '';

  switch (parsed.kind) {
    case 'substitution': {
      refBases = seq[startIdx];
      altBases = parsed.alt!;
      if (parsed.ref && parsed.ref !== refBases) {
        throw new VariantError(
          `参照配列の不一致: c.${formatPosition(parsed.start)} の塩基は ${tx.accession} では ` +
            `"${refBases}" ですが、入力では "${parsed.ref}" と記載されています。` +
            ' 参照配列のバージョンまたは位置を確認してください。',
        );
      }
      break;
    }
    case 'deletion': {
      refBases = seq.slice(startIdx, endIdx + 1);
      altBases = '';
      if (parsed.ref && parsed.ref !== refBases) {
        throw new VariantError(
          `参照配列の不一致: 欠失範囲の塩基は ${tx.accession} では "${refBases}" ですが、` +
            `入力では "${parsed.ref}" と記載されています。`,
        );
      }
      const shifted = shift3prime(seq, startIdx, refBases.length);
      if (shifted !== startIdx && !exonLevel) {
        notes.push(
          'HGVS の 3′ ルールでは、この欠失はより 3′ 側の等価な位置で記載します（配列上の結果は同一です）。',
        );
      }
      break;
    }
    case 'duplication': {
      const dup = seq.slice(startIdx, endIdx + 1);
      if (exonLevel) {
        // エクソンのコピーは最後のエクソンの直後に入る（直列重複）。挿入として扱う
        changeIndex = endIdx + 1;
        refBases = '';
        altBases = dup;
        break;
      }
      if (parsed.ref && parsed.ref !== dup) {
        throw new VariantError(
          `参照配列の不一致: 重複範囲の塩基は ${tx.accession} では "${dup}" ですが、` +
            `入力では "${parsed.ref}" と記載されています。`,
        );
      }
      refBases = dup;
      altBases = dup + dup;
      break;
    }
    case 'insertion': {
      if (endIdx !== startIdx + 1) {
        throw new VariantError(
          '挿入 (ins) は隣接する 2 つの位置で指定してください（例: c.68_69insATG）。',
        );
      }
      changeIndex = endIdx;
      refBases = '';
      altBases = parsed.alt!;
      break;
    }
    case 'delins': {
      refBases = seq.slice(startIdx, endIdx + 1);
      altBases = parsed.alt!;
      if (parsed.ref && parsed.ref !== refBases) {
        throw new VariantError(
          `参照配列の不一致: 欠失範囲の塩基は ${tx.accession} では "${refBases}" ですが、` +
            `入力では "${parsed.ref}" と記載されています。`,
        );
      }
      break;
    }
    case 'inversion': {
      refBases = seq.slice(startIdx, endIdx + 1);
      altBases = reverseComplement(refBases);
      break;
    }
    case 'identity': {
      refBases = seq.slice(startIdx, endIdx + 1);
      altBases = refBases;
      break;
    }
  }

  const altSequence = seq.slice(0, changeIndex) + altBases + seq.slice(changeIndex + refBases.length);
  const lengthDelta = altBases.length - refBases.length;
  const changeEnd = changeIndex + refBases.length; // 0-based, 排他

  // CDS 開始位置の補正（バリアントが開始コドンより完全に上流にある場合のみずれる）
  const altCdsStart = changeEnd <= tx.cdsStart - 1 ? tx.cdsStart + lengthDelta : tx.cdsStart;

  const refCds = seq.slice(tx.cdsStart - 1, tx.cdsEnd);
  const refProtein = translate(refCds);
  // バリアントアレルは CDS 開始から転写産物末端まで翻訳し、最初の終止コドンで打ち切る
  const altProtein = translate(altSequence.slice(altCdsStart - 1));
  const altHasStop = altProtein.endsWith('*');
  const altCds = altSequence.slice(altCdsStart - 1, altCdsStart - 1 + altProtein.length * 3);

  if (tx.proteinSequence && refProtein.replace(/\*$/, '') !== tx.proteinSequence) {
    notes.push(
      '参照 CDS の翻訳結果が GenBank 記載のタンパク質配列と一致しませんでした（レコードの注釈を確認してください）。',
    );
  }
  if (!altHasStop) {
    notes.push('バリアントアレルでは転写産物の末端までに終止コドンが現れませんでした。');
  }

  // 領域判定
  const inCds = changeEnd > tx.cdsStart - 1 && changeIndex < tx.cdsEnd;
  const startCodonAffected = inCds && changeIndex < tx.cdsStart + 2 && changeEnd > tx.cdsStart - 1;

  let consequence: Consequence;
  let hgvsP: string;
  let proteinChangeStart: number | null;
  let proteinComputed = true;

  if (parsed.kind === 'identity' || (refBases === altBases && lengthDelta === 0)) {
    consequence = 'no_change';
    hgvsP = 'p.(=)';
    proteinChangeStart = null;
  } else if (!inCds) {
    consequence = changeEnd <= tx.cdsStart - 1 ? 'utr5' : 'utr3';
    hgvsP = 'p.(=)';
    proteinChangeStart = null;
    proteinComputed = false;
  } else {
    const frameshift = lengthDelta % 3 !== 0;
    const change = describeProteinChange(
      refProtein,
      altProtein,
      altHasStop,
      frameshift,
      startCodonAffected,
      frameshift ? 0 : lengthDelta / 3,
    );
    consequence = change.consequence;
    hgvsP = change.hgvsP;
    proteinChangeStart = change.position;
  }

  const codonNumber =
    parsed.start.region === 'cds' && inCds ? Math.ceil(parsed.start.base / 3) : null;

  const base: Omit<VariantAnalysis, 'description'> = {
    transcript: tx,
    parsed,
    hgvsC,
    changeIndex,
    refBases,
    altBases,
    altSequence,
    altCdsStart,
    refCds,
    altCds,
    refProtein,
    altProtein,
    altHasStop,
    consequence,
    hgvsP,
    proteinChangeStart,
    proteinComputed,
    codonNumber,
    exonNumber: exonNumberAt(changeIndex + 1, tx),
    notes,
    ...(exonLevel ? { exonLevel } : {}),
  };

  return { ...base, description: buildDescription(base) };
}

/** エクソン番号（参照配列の /number、なければ並び順）→ tx.exons のインデックス */
function exonIndexByNumber(tx: TranscriptRecord, n: number): number {
  const byNumber = tx.exons.findIndex((e) => e.number !== undefined && parseInt(e.number, 10) === n);
  if (byNumber >= 0) return byNumber;
  return tx.exons.every((e) => e.number === undefined) && n >= 1 && n <= tx.exons.length ? n - 1 : -1;
}

function exonNumberOf(tx: TranscriptRecord, i: number): number {
  const n = tx.exons[i].number ? parseInt(tx.exons[i].number!, 10) : NaN;
  return Number.isFinite(n) ? n : i + 1;
}

/**
 * エクソン全体を含む欠失・重複なら、含まれる最初と最後のエクソン（tx.exons のインデックス）を返す。
 *
 * - エクソン番号での指定（exon3-5del）
 * - ブレークポイントがイントロン（または転写産物の外側）にあり、その間にエクソン全体が含まれる c. 記載
 *   （c.213-?_317+?del、c.(212+1_213-1)_(317+1_318-1)del、c.213-1500_317+2000del など）
 *
 * ブレークポイントがエクソンの内部にある場合や、エクソンを丸ごと含まない場合は null。
 */
function resolveExonRange(tx: TranscriptRecord, parsed: ParsedVariant): { first: number; last: number } | null {
  if (parsed.kind !== 'deletion' && parsed.kind !== 'duplication') return null;

  if (parsed.exonRange) {
    if (tx.exons.length === 0) {
      throw new VariantError(`参照配列 ${tx.accession} にはエクソンの注釈がないため、エクソン番号で指定できません。`);
    }
    const first = exonIndexByNumber(tx, parsed.exonRange.first);
    const last = exonIndexByNumber(tx, parsed.exonRange.last);
    if (first < 0 || last < 0) {
      throw new VariantError(
        `参照配列 ${tx.accession} のエクソンは ${exonNumberOf(tx, 0)}〜${exonNumberOf(tx, tx.exons.length - 1)} です` +
          `（指定: エクソン ${parsed.exonRange.first}${parsed.exonRange.last !== parsed.exonRange.first ? `〜${parsed.exonRange.last}` : ''}）。`,
      );
    }
    return { first: Math.min(first, last), last: Math.max(first, last) };
  }

  const { start, end } = parsed;
  if (start.offset === 0 && end.offset === 0) return null;
  if (tx.exons.length === 0) return null;

  // 位置は「アンカー（エクソン上の塩基）+ イントロン方向のオフセット」。アンカーは 1-based で扱う
  const anchor = (p: CPosition) => cPositionToIndex({ ...p, offset: 0 }, tx) + 1;
  const a = anchor(start);
  const b = anchor(end);
  const exonStartsAt = (x: number) => tx.exons.findIndex((e) => e.start === x);
  const exonEndsAt = (x: number) => tx.exons.findIndex((e) => e.end === x);

  // 欠失・重複が始まる最初のエクソン
  let first: number;
  if (start.offset <= 0) {
    // エクソンの手前のイントロン、またはエクソンの先頭の塩基から
    first = exonStartsAt(a);
  } else {
    // エクソンの直後のイントロンから → 次のエクソンから
    const i = exonEndsAt(a);
    first = i < 0 ? -1 : i + 1;
  }
  // 最後のエクソン
  let last: number;
  if (end.offset >= 0) {
    last = exonEndsAt(b);
  } else {
    const i = exonStartsAt(b);
    last = i < 0 ? -1 : i - 1;
  }
  if (first < 0 || last < 0 || first >= tx.exons.length || last < first) return null;
  return { first, last };
}

/** エクソン単位の欠失・重複の読み枠を判定する（転写産物の座標は 1-based） */
function classifyExonFrame(
  tx: TranscriptRecord,
  kind: 'deletion' | 'duplication',
  s: number,
  e: number,
  includesFirstExon: boolean,
  includesLastExon: boolean,
): ExonFrame {
  const length = e - s + 1;
  if (kind === 'deletion') {
    if (e < tx.cdsStart || s > tx.cdsEnd) return 'utr';
    if (s <= tx.cdsStart + 2 && e >= tx.cdsStart) return 'start_codon';
    if (e >= tx.cdsEnd - 2) return 'stop_codon';
    return length % 3 === 0 ? 'in_frame' : 'out_of_frame';
  }
  // 重複: コピーは最後のエクソンの直後（直列・同じ向き）に入ると仮定する
  if (includesFirstExon || includesLastExon) return 'undetermined';
  if (e < tx.cdsStart || e >= tx.cdsEnd) return 'utr';
  return length % 3 === 0 ? 'in_frame' : 'out_of_frame';
}

/** エクソン単位の欠失・重複の HGVS.c（ブレークポイントが不確定なら括弧で表す） */
function exonLevelHgvs(tx: TranscriptRecord, parsed: ParsedVariant, first: number, last: number): string {
  const op = parsed.kind === 'deletion' ? 'del' : 'dup';
  if (!parsed.uncertain && !parsed.exonRange) return parsed.normalized;
  const exons = tx.exons;
  const label = (index1: number) => indexToCLabel(index1 - 1, tx);
  const startPart =
    first === 0
      ? `(?_${label(exons[0].start)})`
      : `(${label(exons[first - 1].end)}+1_${label(exons[first].start)}-1)`;
  const endPart =
    last === exons.length - 1
      ? `(${label(exons[last].end)}_?)`
      : `(${label(exons[last].end)}+1_${label(exons[last + 1].start)}-1)`;
  return `c.${startPart}_${endPart}${op}`;
}

export function exonRangeText(x: ExonLevelChange): string {
  const a = x.exons[0].number;
  const b = x.exons[x.exons.length - 1].number;
  return a === b ? `エクソン ${a}` : `エクソン ${a}〜${b}`;
}

/** エクソン単位の欠失・重複を解析する（mRNA から該当エクソンを除く／直後に繰り返す） */
function analyzeExonLevel(tx: TranscriptRecord, parsed: ParsedVariant, first: number, last: number): VariantAnalysis {
  const kind = parsed.kind as 'deletion' | 'duplication';
  const s = tx.exons[first].start;
  const e = tx.exons[last].end;
  // 参照配列のエクソンは隣り合っている前提（mRNA 上で連続）
  for (let i = first; i < last; i += 1) {
    if (tx.exons[i].end + 1 !== tx.exons[i + 1].start) {
      throw new VariantError(`参照配列 ${tx.accession} のエクソンの注釈が連続していないため、エクソン単位で解析できません。`);
    }
  }
  const spans: ExonSpan[] = [];
  for (let i = first; i <= last; i += 1) {
    const x = tx.exons[i];
    spans.push({
      number: exonNumberOf(tx, i),
      start: x.start,
      end: x.end,
      cStart: indexToCLabel(x.start - 1, tx),
      cEnd: indexToCLabel(x.end - 1, tx),
      length: x.end - x.start + 1,
      codingLength: Math.max(0, Math.min(x.end, tx.cdsEnd) - Math.max(x.start, tx.cdsStart) + 1),
    });
  }
  const includesFirstExon = first === 0;
  const includesLastExon = last === tx.exons.length - 1;
  const breakpoint = (p: CPosition | null, fallback1: number): ExonBreakpoint => {
    if (!p || p.offsetUnknown) {
      return { c: indexToCLabel(fallback1 - 1, tx), base: tx.sequence[fallback1 - 1], offset: 0, unknown: true };
    }
    const index0 = cPositionToIndex({ ...p, offset: 0 }, tx);
    return { c: indexToCLabel(index0, tx), base: tx.sequence[index0], offset: p.offset, unknown: false };
  };
  const known = !parsed.exonRange;
  const exonLevel: ExonLevelChange = {
    kind,
    exons: spans,
    length: e - s + 1,
    codingLength: spans.reduce((n, x) => n + x.codingLength, 0),
    frame: classifyExonFrame(tx, kind, s, e, includesFirstExon, includesLastExon),
    includesFirstExon,
    includesLastExon,
    exonTotal: tx.exons.length,
    breakpoints: [breakpoint(known ? parsed.start : null, s), breakpoint(known ? parsed.end : null, e)],
  };

  const normalized = exonLevelHgvs(tx, parsed, first, last);
  const resolved: ParsedVariant = {
    ...parsed,
    normalized,
    start: { region: 'cds', base: 0, offset: 0, raw: '' },
    end: { region: 'cds', base: 0, offset: 0, raw: '' },
    ref: undefined,
  };
  // 開始・終了は c. 位置として扱えるよう、エクソンの端の位置に置き換える
  const toPos = (index1: number): CPosition => {
    if (index1 < tx.cdsStart) return { region: 'utr5', base: index1 - tx.cdsStart, offset: 0, raw: '' };
    if (index1 > tx.cdsEnd) return { region: 'utr3', base: index1 - tx.cdsEnd, offset: 0, raw: '' };
    return { region: 'cds', base: index1 - tx.cdsStart + 1, offset: 0, raw: '' };
  };
  resolved.start = toPos(s);
  resolved.end = toPos(e);

  const hgvsC = `${tx.accession}(${tx.gene}):${normalized}`;
  const a = analyzeRange(tx, resolved, hgvsC, s - 1, e - 1, exonLevel);

  // 重複したエクソンが終止コドンより下流（または開始コドンより上流）に入るなら、タンパク質は変わらない
  let consequence = a.consequence;
  if (consequence === 'synonymous' || consequence === 'no_change') {
    consequence = e < tx.cdsStart ? 'utr5' : 'utr3';
  }
  const result: Omit<VariantAnalysis, 'description'> = {
    ...a,
    consequence,
    hgvsP: consequence === 'utr5' || consequence === 'utr3' ? 'p.(=)' : a.hgvsP,
    proteinChangeStart: consequence === 'utr5' || consequence === 'utr3' ? null : a.proteinChangeStart,
    // 範囲の先頭のコドン番号は、エクソン単位の変化では意味が薄いので示さない
    codonNumber: null,
    exonNumber: null,
    notes: [...exonLevelNotes(exonLevel, parsed), ...a.notes],
  };

  // 終止コドンを含む最終エクソンの欠失: mRNA の 3′ 側が分からないので、タンパク質は予測しない
  if (exonLevel.kind === 'deletion' && exonLevel.frame === 'stop_codon' && exonLevel.includesLastExon) {
    const unknown: Omit<VariantAnalysis, 'description'> = {
      ...result,
      consequence: 'stop_loss',
      hgvsP: 'p.?',
      proteinChangeStart: null,
      proteinComputed: false,
      altProtein: result.refProtein,
      altCds: result.refCds,
      altHasStop: result.refProtein.endsWith('*'),
      notes: result.notes.filter((n) => !n.startsWith('バリアントアレルでは転写産物の末端までに終止コドンが現れません')),
    };
    return {
      ...unknown,
      description:
        `${describeExonLevel(exonLevel)}終止コドンを含む最終エクソンが失われるため、` +
        'C 末端側のアミノ酸配列と mRNA の安定性への影響は本ツールでは予測できません。',
    };
  }

  const proteinText = buildDescription(result);
  const junction =
    exonLevel.frame === 'in_frame' && consequence === 'nonsense'
      ? '読み枠は保たれますが、エクソンのつなぎ目に新たな終止コドンが生じます。'
      : '';
  return { ...result, description: `${describeExonLevel(exonLevel)}${junction}${proteinText}` };
}

function exonLevelNotes(x: ExonLevelChange, parsed: ParsedVariant): string[] {
  const notes: string[] = [];
  notes.push(
    'エクソン番号は参照配列（NM_）の注釈に基づきます。文献や検査報告で使われる従来の番号（legacy numbering）と異なる場合があります。',
  );
  if (x.kind === 'duplication') {
    notes.push(
      '重複は、エクソンのコピーが元のエクソンの直後に同じ向きで並ぶ（直列重複）と仮定して解析しています。' +
        '重複の位置や向きが異なる場合、結果は当てはまりません。',
    );
  }
  if (parsed.uncertain) {
    notes.push('ブレークポイントはイントロン内（位置は不確定）とし、エクソン全体が欠失・重複すると仮定しています。');
  }
  if (x.kind === 'deletion' && x.includesFirstExon) {
    notes.push('先頭エクソン（転写開始点）を含む欠失のため、転写そのものが起こらない可能性があります。');
  }
  if (x.kind === 'deletion' && x.includesLastExon) {
    notes.push('最終エクソン（mRNA の 3′ 末端・ポリ A 付加部位）を含む欠失のため、mRNA の 3′ 側の構造は予測できません。');
  }
  return notes;
}

/** 読み枠の判定を説明する文（タンパク質の説明の前に付ける） */
function describeExonLevel(x: ExonLevelChange): string {
  const what = x.kind === 'deletion' ? '欠失' : '重複';
  const head = `${exonRangeText(x)}（計 ${x.length.toLocaleString('en-US')} 塩基）の${what}です。`;
  const q = Math.floor(x.length / 3);
  const r = x.length % 3;
  const arith = r === 0 ? `${x.length} = 3 × ${q}` : `${x.length} = 3 × ${q} + ${r}`;
  switch (x.frame) {
    case 'in_frame':
      return `${head}${what}する塩基数が 3 の倍数（${arith}）のため、読み枠は保たれます（in-frame）。`;
    case 'out_of_frame':
      return `${head}${what}する塩基数が 3 の倍数ではない（${arith}）ため、下流の読み枠がずれます（out-of-frame）。`;
    case 'utr':
      return x.kind === 'deletion'
        ? `${head}CDS（コード領域）を含まないため、読み枠には影響しません。`
        : `${head}重複したコピーが CDS の外側に入るため、読み枠には影響しません。`;
    case 'start_codon':
      return `${head}開始コドンを含むため、in-frame / out-of-frame の判定の対象外です（参考: ${arith}）。`;
    case 'stop_codon':
      return `${head}終止コドンを含むため、in-frame / out-of-frame の判定の対象外です（参考: ${arith}）。`;
    case 'undetermined':
      return (
        `${head}転写産物の${x.includesFirstExon ? '先頭' : '最終'}エクソンを含む重複のため、重複したコピーが mRNA に含まれるか分からず、` +
        `読み枠は判定できません（参考: ${arith}）。以下は、仮にコピーがそのまま mRNA に含まれた場合の予測です。`
      );
  }
}

/** 転写産物上の 0-based インデックス → c. 記法の位置文字列 */
export function indexToCLabel(index0: number, tx: TranscriptRecord): string {
  const pos1 = index0 + 1;
  if (pos1 < tx.cdsStart) return `${pos1 - tx.cdsStart}`;
  if (pos1 > tx.cdsEnd) return `*${pos1 - tx.cdsEnd}`;
  return `${pos1 - tx.cdsStart + 1}`;
}
