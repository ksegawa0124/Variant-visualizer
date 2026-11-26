import { useId, useMemo, useState } from 'react';
import {
  allGenesToTsv,
  CNV_INFO,
  classifyGenes,
  exonText,
  genesToTsv,
  type CnvEntryResult,
  type CnvResult,
} from '../lib/cnv';
import { cytobandLabel, formatRange, formatSpan, PRINT_THEME, SCREEN_THEME } from '../lib/chrommap';
import { CNV_FONT_SIZES, renderCnvMap, type CnvFontSize } from '../lib/cnvmap';
import {
  CLINGEN_DATE,
  clingenDosage,
  clingenDosageUrl,
  DOSAGE_SCORE_TEXT,
  scoreLabel,
} from '../lib/clingen';
import { downloadText } from '../lib/download';
import { svgToCanvas } from '../lib/svgRaster';
import { ucscBrowserUrl } from '../lib/ucsc';
import { ExportButtons } from './ExportButtons';

interface Props {
  result: CnvResult;
  assemblyLabel: string;
  /** 複数の CNV を並べるときの番号（1 始まり）。1 件だけなら省略 */
  no?: number;
}

/** 例: chr17 → 17 番染色体 / chrX → X 染色体 */
function chromosomeName(chrom: string): string {
  const n = chrom.replace(/^chr/, '');
  return /^\d+$/.test(n) ? `${n} 番染色体` : `${n} 染色体`;
}

/** ClinGen の HI / TS スコアのセル。説明はツールチップで示す */
function ScoreCell({ score }: { score: string | null | undefined }) {
  const title =
    score === undefined
      ? 'ClinGen Dosage Sensitivity の一覧にない遺伝子'
      : score === null
        ? 'Not yet evaluated'
        : (DOSAGE_SCORE_TEXT[score] ?? '');
  return (
    <td className={`dosage dosage-${score ?? 'none'}`} title={title || undefined}>
      {scoreLabel(score)}
    </td>
  );
}

const RELATION_ORDER = { contained: 0, left: 1, spans: 1, right: 1, outside: 2 } as const;

function useCnvModel(result: CnvResult) {
  const { region, chromosome, window: win, genes } = result;
  const hits = useMemo(() => (genes ? classifyGenes(genes, region) : []), [genes, region]);
  const inside = useMemo(() => hits.filter((h) => h.relation !== 'outside'), [hits]);
  const model = useMemo(
    () => ({ chromosome, region, window: win, hits, genesFailed: genes === null }),
    [chromosome, region, win, hits, genes],
  );
  return { hits, inside, model };
}

/** ページ上部の概要カード（種類・範囲・サイズ・含まれる遺伝子の数） */
export function CnvSummary({ result, assemblyLabel, no }: Props) {
  const { region, chromosome } = result;
  const info = CNV_INFO[region.type];
  const { inside } = useCnvModel(result);
  const len = region.end - region.start;
  const contained = inside.filter((h) => h.relation === 'contained');
  const cut = inside.filter((h) => h.relation !== 'contained');
  const coding = (list: typeof inside) => list.filter((h) => h.coding).length;

  return (
    <section
      className="summary cnv-summary"
      aria-label="CNV の概要"
      style={{ borderLeftColor: info.color }}
    >
      <div className="summary-variant">
        <h2>
          {no !== undefined && (
            <span className="entry-tag" style={{ background: info.color }}>
              #{no}
            </span>
          )}
          <span className="cnv-type" style={{ background: info.color }}>
            {info.label}
          </span>
          <span className="hgvsc">{formatRange(region.chrom, region.start, region.end)}</span>
        </h2>
      </div>

      <p className="summary-description">
        {info.ja}。{chromosomeName(region.chrom)}の{' '}
        <strong>{cytobandLabel(chromosome, region.start, region.end)}</strong> にあたる{' '}
        {formatSpan(len)} の範囲です。
        {result.genes &&
          (inside.length === 0
            ? ' この範囲に重なる遺伝子（RefSeq Select）はありません。'
            : ` 範囲に重なる遺伝子は ${inside.length} 個です。`)}
      </p>

      <dl className="summary-meta">
        <div>
          <dt>リファレンスゲノム</dt>
          <dd>{assemblyLabel}</dd>
        </div>
        <div>
          <dt>サイズ</dt>
          <dd>
            {len.toLocaleString('en-US')} bp（{formatSpan(len)}）
          </dd>
        </div>
        <div>
          <dt>範囲に完全に含まれる遺伝子</dt>
          <dd>
            {result.genes ? `${contained.length}（うちタンパク質コード ${coding(contained)}）` : '—'}
          </dd>
        </div>
        <div>
          <dt>ブレークポイントで切断される遺伝子</dt>
          <dd>{result.genes ? `${cut.length}（うちタンパク質コード ${coding(cut)}）` : '—'}</dd>
        </div>
      </dl>
    </section>
  );
}

/** 染色体上の位置と周辺の図、および範囲内の遺伝子の一覧 */
export function CnvDetails({ result, assemblyLabel, no }: Props) {
  const { region, chromosome, window: win, assembly } = result;
  const info = CNV_INFO[region.type];
  const { inside, model } = useCnvModel(result);
  const [fontSize, setFontSize] = useState<CnvFontSize>('small');
  const fontLabelId = useId();

  const screen = useMemo(
    () => renderCnvMap(model, { theme: SCREEN_THEME, fontSize }),
    [model, fontSize],
  );
  const rows = useMemo(
    () =>
      [...inside].sort(
        (a, b) =>
          RELATION_ORDER[a.relation] - RELATION_ORDER[b.relation] ||
          a.gene.txStart - b.gene.txStart,
      ),
    [inside],
  );

  const band = cytobandLabel(chromosome, region.start, region.end);
  const range = formatRange(region.chrom, region.start, region.end);
  const stem = `CNV_${region.chrom}_${region.start + 1}-${region.end}_${info.label}_${assembly}`;

  const exportMap = () => {
    const out = renderCnvMap(model, {
      theme: PRINT_THEME,
      fontSize,
      legend: true,
      header: {
        title: `CNV の位置と周辺の遺伝子 — ${info.label}`,
        subtitle: [assemblyLabel, range, band, formatSpan(region.end - region.start)].join('　|　'),
      },
    });
    return svgToCanvas(out.svg, out.width, out.height, 2);
  };

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h3>{no !== undefined ? `#${no} ` : ''}染色体上の位置と周辺の遺伝子</h3>
          <span className="field-hint">
            染色体 → CNV の範囲（前後 5% を含む）の順に拡大しています
          </span>
        </div>

        <div className="size-switch">
          <span id={fontLabelId}>図の文字サイズ</span>
          <div role="radiogroup" aria-labelledby={fontLabelId}>
            {CNV_FONT_SIZES.map((f) => (
              <button
                key={f.key}
                type="button"
                role="radio"
                aria-checked={fontSize === f.key}
                className={fontSize === f.key ? 'on' : undefined}
                onClick={() => setFontSize(f.key)}
                title={f.scale === 1 ? '標準の大きさ' : `標準の ${f.scale} 倍`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <span className="field-hint">遺伝子名・CNV の種類とサイズ・座標・バンド名に適用（PNG にも反映）</span>
        </div>

        {/* 図は自前の SVG 文字列。内容は入力した座標と、エスケープ済みの遺伝子名だけ */}
        <div className="chrom-map" dangerouslySetInnerHTML={{ __html: screen.svg }} />

        <ul className="legend">
          <li>
            <span className="swatch" style={{ background: info.color, borderColor: info.color }} />{' '}
            CNV（{info.label}）の範囲
          </li>
          <li>
            <span className="swatch map-legend-cds" /> 範囲内の遺伝子
          </li>
          <li>
            <span className="swatch" style={{ background: info.color, borderColor: info.color }} />{' '}
            ブレークポイントで切断される遺伝子
          </li>
          <li>
            <span className="swatch map-legend-out" /> 範囲外の遺伝子
          </li>
          <li>
            <span className="swatch map-legend-cds map-legend-uncurated" /> 薄い色: ClinGen の HI / TS
            score が登録されていない遺伝子
          </li>
          <li>
            <span className="map-legend-intron" aria-hidden="true">
              ›››
            </span>{' '}
            矢印は転写方向（太い部分がコード領域、細い部分が UTR）
          </li>
        </ul>

        {result.geneError && (
          <p className="hint warn">
            遺伝子の情報を取得できなかったため、遺伝子は表示していません。{result.geneError}
            「入力条件を変更する」を開いて、もう一度実行すると再取得します。
          </p>
        )}

        <ExportButtons render={exportMap} fileName={`${stem}.png`} />

        <p className="hint">
          <a
            href={ucscBrowserUrl(assembly, region.chrom, win.lo + 1, win.hi)}
            target="_blank"
            rel="noopener noreferrer"
          >
            UCSC Genome Browser でこの範囲を開く ↗
          </a>
          　遺伝子は RefSeq Select（MANE Select を含む代表転写産物）のある遺伝子を表示しています。
        </p>
      </section>

      {result.genes && (
        <section className="panel">
          <div className="panel-head">
            <h3>
              {no !== undefined ? `#${no} ` : ''}範囲に重なる遺伝子（{rows.length}）
            </h3>
            <span className="field-hint">完全に含まれる遺伝子、ブレークポイントで切断される遺伝子の順（それぞれ位置の昇順）。遺伝子名は ClinGen Dosage Sensitivity のページにリンクしています</span>
          </div>

          {rows.length === 0 ? (
            <p className="empty">この範囲に重なる遺伝子は見つかりませんでした。</p>
          ) : (
            <>
              <div className="table-scroll gene-scroll">
                <table className="compare-table gene-table">
                  <thead>
                    <tr>
                      <th>遺伝子</th>
                      <th>参照配列</th>
                      <th>位置</th>
                      <th>種類</th>
                      <th title="Haploinsufficiency score（ClinGen）">HI score</th>
                      <th title="Triplosensitivity score（ClinGen）">TS score</th>
                      <th>重なるエクソン</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((h) => {
                      const dosage = h.gene.gene ? clingenDosage(h.gene.gene) : undefined;
                      return (
                        <tr key={h.gene.accession}>
                          <td className="strong">
                            {h.gene.gene ? (
                              <a
                                href={clingenDosageUrl(h.gene.gene)}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="ClinGen Dosage Sensitivity で開く"
                              >
                                {h.gene.gene}
                              </a>
                            ) : (
                              <a
                                href={ucscBrowserUrl(
                                  assembly,
                                  h.gene.chrom,
                                  h.gene.txStart + 1,
                                  h.gene.txEnd,
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="UCSC Genome Browser で開く"
                              >
                                {h.gene.accession}
                              </a>
                            )}
                          </td>
                          <td className="mono small">{h.gene.accession}</td>
                          <td className="mono small">
                            {formatRange(h.gene.chrom, h.gene.txStart, h.gene.txEnd)}
                          </td>
                          <td>{h.coding ? 'タンパク質コード' : '非コード'}</td>
                          <ScoreCell score={dosage?.hi} />
                          <ScoreCell score={dosage?.ts} />
                          <td className="small">{exonText(h)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="hint dosage-note">
                HI score（Haploinsufficiency）・TS score（Triplosensitivity）は ClinGen Dosage
                Sensitivity の評価です（{CLINGEN_DATE} 時点の一覧を同梱）。
                {'3: 十分な根拠、2: 一定の根拠、1: わずかな根拠、0: 根拠なし、' +
                  '30: 常染色体潜性の表現型に関連、40: 量感受性の可能性は低い、' +
                  '未評価: ClinGen で未評価、—: ClinGen の一覧にない遺伝子'}
              </p>
              <div className="downloads">
                <button
                  type="button"
                  className="ghost"
                  onClick={() => downloadText(genesToTsv(rows), `${stem}_genes.tsv`, 'text/tab-separated-values')}
                >
                  遺伝子リストを TSV で保存
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}

/** 複数の CNV のうち 1 件ぶん（概要・図・遺伝子一覧）。失敗した CNV はエラーを示す */
export function CnvBlock({
  entry,
  assemblyLabel,
  multi,
}: {
  entry: CnvEntryResult;
  assemblyLabel: string;
  multi: boolean;
}) {
  const no = multi ? entry.index + 1 : undefined;
  return (
    <div className="cnv-block" id={`cnv-${entry.index + 1}`}>
      {entry.result ? (
        <>
          <CnvSummary result={entry.result} assemblyLabel={assemblyLabel} no={no} />
          <CnvDetails result={entry.result} assemblyLabel={assemblyLabel} no={no} />
        </>
      ) : (
        <div className="error" role="alert">
          <strong>
            {no !== undefined ? `#${no} ` : ''}図示できませんでした
            <span className="cnv-error-input">
              {CNV_INFO[entry.input.type].label}　{entry.input.position}
            </span>
          </strong>
          <p>{entry.error}</p>
        </div>
      )}
    </div>
  );
}

function jumpTo(no: number) {
  document.getElementById(`cnv-${no}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** 複数の CNV を 1 枚の表で見比べる。行を押すとその CNV の図へ移動する */
export function CnvOverview({
  entries,
  assemblyLabel,
}: {
  entries: CnvEntryResult[];
  assemblyLabel: string;
}) {
  const rows = useMemo(
    () =>
      entries.map((e) => {
        const r = e.result;
        const hits = r?.genes ? classifyGenes(r.genes, r.region).filter((h) => h.relation !== 'outside') : null;
        return { entry: e, hits };
      }),
    [entries],
  );

  const exportable = rows.filter(
    (r): r is { entry: CnvEntryResult & { result: CnvResult }; hits: NonNullable<typeof r.hits> } =>
      r.entry.result !== null && r.hits !== null,
  );

  return (
    <section className="panel">
      <div className="panel-head">
        <h3>CNV の一覧（{entries.length}）</h3>
        <span className="field-hint">リファレンスゲノム {assemblyLabel}</span>
      </div>

      <p className="select-hint">
        <span className="select-hint-icon" aria-hidden="true">
          ↓
        </span>
        <span>
          <strong>表の行をクリック</strong>
          すると、下のその CNV の図と遺伝子一覧へ移動します。CNV ごとに、染色体上の位置と周辺の遺伝子を図示しています。
        </span>
      </p>

      <div className="table-scroll">
        <table className="compare-table cnv-overview">
          <thead>
            <tr>
              <th>#</th>
              <th>種類</th>
              <th>染色体位置</th>
              <th>バンド</th>
              <th>サイズ</th>
              <th>完全に含まれる遺伝子</th>
              <th>切断される遺伝子</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ entry, hits }) => {
              const r = entry.result;
              const no = entry.index + 1;
              const go = () => jumpTo(no);
              const onKey = (ev: React.KeyboardEvent) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault();
                  go();
                }
              };
              if (!r) {
                return (
                  <tr key={entry.id} tabIndex={0} role="button" onClick={go} onKeyDown={onKey}>
                    <td>
                      <span className="entry-tag small" style={{ background: CNV_INFO[entry.input.type].color }}>
                        #{no}
                      </span>
                    </td>
                    <td>{CNV_INFO[entry.input.type].label}</td>
                    <td className="mono small">{entry.input.position}</td>
                    <td colSpan={4} className="cnv-row-error">
                      図示できませんでした: {entry.error}
                    </td>
                  </tr>
                );
              }
              const info = CNV_INFO[r.region.type];
              const contained = hits?.filter((h) => h.relation === 'contained') ?? [];
              const cut = hits?.filter((h) => h.relation !== 'contained') ?? [];
              return (
                <tr key={entry.id} tabIndex={0} role="button" onClick={go} onKeyDown={onKey}>
                  <td>
                    <span className="entry-tag small" style={{ background: info.color }}>
                      #{no}
                    </span>
                  </td>
                  <td className="strong" style={{ color: info.color }}>
                    {info.label}
                  </td>
                  <td className="mono small">{formatRange(r.region.chrom, r.region.start, r.region.end)}</td>
                  <td>{cytobandLabel(r.chromosome, r.region.start, r.region.end)}</td>
                  <td>{formatSpan(r.region.end - r.region.start)}</td>
                  <td>{hits ? contained.length : '—'}</td>
                  <td>{hits ? cut.length : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {exportable.length > 0 && (
        <div className="downloads">
          <button
            type="button"
            className="ghost"
            onClick={() =>
              downloadText(
                allGenesToTsv(
                  exportable.map((r) => ({
                    no: r.entry.index + 1,
                    region: r.entry.result.region,
                    hits: r.hits,
                  })),
                ),
                'CNV_genes_all.tsv',
                'text/tab-separated-values',
              )
            }
          >
            全 CNV の遺伝子リストを TSV で保存
          </button>
        </div>
      )}
    </section>
  );
}
