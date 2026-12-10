import { useState } from 'react';
import {
  CONSEQUENCE_INFO,
  EXON_FRAME_INFO,
  exonRangeText,
  type ExonLevelChange,
  type VariantAnalysis,
} from '../lib/variant';
import { variantColor, variantTag } from '../lib/palette';
import type { Assembly, GenomicMapping } from '../lib/ncbi';

interface Props {
  analysis: VariantAnalysis;
  assembly: Assembly;
  genomic: GenomicMapping | null;
  genomicPending: boolean;
  warnings: string[];
  /** 複数バリアントを比較しているときの入力順（単独なら null） */
  tag: number | null;
}

const ASSEMBLY_LABEL: Record<Assembly, string> = {
  GRCh38: 'GRCh38 / hg38',
  GRCh37: 'GRCh37 / hg19',
};

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="copy"
      title={`${label}をコピー`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? 'コピーしました' : 'コピー'}
    </button>
  );
}

/** エクソン単位の欠失・重複: 対象のエクソンと、読み枠の判定の根拠（塩基数と 3 で割った余り） */
function ExonLevelPanel({ x }: { x: ExonLevelChange }) {
  const what = x.kind === 'deletion' ? '欠失' : '重複';
  const remainder = x.length % 3;
  const frame = EXON_FRAME_INFO[x.frame];
  return (
    <div className="exon-level" aria-label={`エクソン単位の${what}`}>
      <div className="exon-level-head">
        <h3>エクソン単位の{what}</h3>
        <span className={`badge severity-${frame.severity}`}>{frame.label}</span>
      </div>
      <dl className="summary-meta exon-level-meta">
        <div>
          <dt>対象のエクソン</dt>
          <dd>
            {exonRangeText(x)}（{x.exons.length} 個 / 全 {x.exonTotal} エクソン）
          </dd>
        </div>
        <div>
          <dt>{what}する塩基数</dt>
          <dd>
            {x.length.toLocaleString('en-US')} bp（うち CDS {x.codingLength.toLocaleString('en-US')} bp）
          </dd>
        </div>
        <div>
          <dt>3 で割った余り</dt>
          <dd>
            {remainder}
            <span className="muted">
              {' '}
              （{x.length} = 3 × {Math.floor(x.length / 3)}
              {remainder ? ` + ${remainder}` : ''}）
            </span>
          </dd>
        </div>
      </dl>
      <div className="table-scroll exon-level-scroll">
        <table className="compare-table exon-level-table">
          <thead>
            <tr>
              <th>エクソン</th>
              <th>c. 位置</th>
              <th className="num">長さ (bp)</th>
              <th className="num" title="エクソンの長さを 3 で割った余り。合計の余りが 0 なら in-frame">
                3 で割った余り
              </th>
            </tr>
          </thead>
          <tbody>
            {x.exons.map((e) => (
              <tr key={e.number}>
                <td>エクソン {e.number}</td>
                <td className="mono">
                  c.{e.cStart}_{e.cEnd}
                </td>
                <td className="num">{e.length.toLocaleString('en-US')}</td>
                <td className="num">{e.length % 3}</td>
              </tr>
            ))}
          </tbody>
          {x.exons.length > 1 && (
            <tfoot>
              <tr>
                <td colSpan={2}>合計</td>
                <td className="num">{x.length.toLocaleString('en-US')}</td>
                <td className="num">{remainder}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

export function SummaryHeader({
  analysis,
  assembly,
  genomic,
  genomicPending,
  warnings,
  tag,
}: Props) {
  const tx = analysis.transcript;
  const info = CONSEQUENCE_INFO[analysis.consequence];

  return (
    <section className="summary" aria-label="バリアントの概要">
      {/* 1. バリアント（参照配列・遺伝子・HGVS.c） */}
      <div className="summary-variant">
        <h2>
          {tag !== null && (
            <span className="entry-tag" style={{ background: variantColor(tag) }}>
              {variantTag(tag)}
            </span>
          )}
          <span className="accession">{tx.accession}</span>
          <span className="paren">(</span>
          <span className="gene">{tx.gene}</span>
          <span className="paren">)</span>
          <span className="sep">:</span>
          <span className="hgvsc">{analysis.parsed.normalized}</span>
        </h2>
        <CopyButton text={analysis.hgvsC} label="HGVS.c" />
      </div>

      <div className="summary-badges">
        {analysis.exonLevel && (
          <span
            className={`badge severity-${EXON_FRAME_INFO[analysis.exonLevel.frame].severity}`}
            title="エクソン単位の欠失・重複による読み枠の判定"
          >
            {EXON_FRAME_INFO[analysis.exonLevel.frame].short}
          </span>
        )}
        <span className={`badge severity-${info.severity}`}>{info.label}</span>
        <span className="badge protein" title="予測されるタンパク質レベルの変化">
          {analysis.hgvsP}
        </span>
        {tx.isMane && (
          <span className="badge mane" title="MANE Select（NCBI と Ensembl が共同で選定した代表転写産物）">
            MANE Select
          </span>
        )}
      </div>

      {/* 2. バリアントの簡易な説明 */}
      <p className="summary-description">{analysis.description}</p>

      {analysis.exonLevel && <ExonLevelPanel x={analysis.exonLevel} />}

      <dl className="summary-meta">
        <div>
          <dt>リファレンスゲノム</dt>
          <dd>{ASSEMBLY_LABEL[assembly]}</dd>
        </div>
        <div>
          <dt>ゲノム座標</dt>
          <dd>
            {genomic ? (
              <code>{genomic.hgvsG}</code>
            ) : genomicPending ? (
              <span className="muted">照会中…</span>
            ) : (
              <span className="muted">取得できませんでした</span>
            )}
          </dd>
        </div>
        <div>
          <dt>タンパク質</dt>
          <dd>
            {tx.proteinId ?? '—'}（
            {analysis.refProtein.replace(/\*$/, '').length}
            {analysis.proteinComputed && (
              <>
                {' → '}
                {analysis.altProtein.replace(/\*$/, '').length}
              </>
            )}{' '}
            aa）
          </dd>
        </div>
        <div>
          <dt>位置</dt>
          <dd>
            {analysis.exonLevel
              ? exonRangeText(analysis.exonLevel)
              : analysis.exonNumber
                ? `エクソン ${analysis.exonNumber}`
                : '—'}
            {analysis.codonNumber ? ` / コドン ${analysis.codonNumber}` : ''}
          </dd>
        </div>
      </dl>

      {(warnings.length > 0 || analysis.notes.length > 0) && (
        <ul className="notes">
          {[...warnings, ...analysis.notes].map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
