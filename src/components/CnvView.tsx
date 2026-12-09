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
import {
  allRegionsToTsv,
  diseaseUrl,
  dosageRegions,
  formatMb,
  hitNote,
  matchRegions,
  percent,
  REGION_RELATION_LABEL,
  regionDataDate,
  regionsToTsv,
  regionUrl,
  relevantScoreName,
  type RegionHit,
} from '../lib/regions';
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

/** CNV に重なる ClinGen の領域（リファレンスゲノムごとの同梱データと照合する） */
function useRegionHits(result: CnvResult): RegionHit[] {
  const { region, assembly } = result;
  return useMemo(() => matchRegions(region, dosageRegions(assembly)), [region, assembly]);
}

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

/** 該当するスコアが 1〜3（量感受性の根拠がある）か */
function isEvidence(score: string | null): boolean {
  return score === '1' || score === '2' || score === '3';
}

/** ClinGen の領域との照合結果 */
function RegionPanel({ result, no }: { result: CnvResult; no?: number }) {
  const { region, assembly } = result;
  const hits = useRegionHits(result);
  const date = regionDataDate(assembly);
  const scoreName = relevantScoreName(region.type);
  const stem = `CNV_${region.chrom}_${region.start + 1}-${region.end}_${CNV_INFO[region.type].label}_${assembly}`;

  return (
    <section className="panel">
      <div className="panel-head">
        <h3>
          {no !== undefined ? `#${no} ` : ''}関連する領域（{hits.length}）
        </h3>
        <span className="field-hint">
          反復性 CNV・症候群の領域など。{CNV_INFO[region.type].label} なので {scoreName} score
          を「該当するスコア」とし、その高い順に並べています
        </span>
      </div>

      {!date ? (
        <p className="hint warn">
          ClinGen の領域データが取り込まれていません。<code>npm run update-clingen</code>{' '}
          を実行してからビルドしてください。
        </p>
      ) : hits.length === 0 ? (
        <p className="empty">この CNV に重なる ClinGen の領域はありません。</p>
      ) : (
        <>
          <div className="table-scroll gene-scroll">
            <table className="compare-table gene-table region-table">
              <colgroup>
                <col className="region-col-name" />
                <col span={2} className="region-col-score" />
                <col span={3} className="region-col-num" />
                <col className="region-col-disease" />
                <col className="region-col-comment" />
              </colgroup>
              <thead>
                <tr>
                  <th>領域</th>
                  <th className="dosage" title="Haploinsufficiency score（ClinGen）">HI</th>
                  <th className="dosage" title="Triplosensitivity score（ClinGen）">TS</th>
                  <th className="num" title="ClinGen に登録されている領域のサイズ">領域の全長（Mb）</th>
                  <th className="num" title="CNV と領域が重なっている長さ">Overlapしている長さ</th>
                  <th className="num" title="領域の全長のうち、CNV と重なっている割合">Overlapしている割合</th>
                  <th>疾患</th>
                  <th>コメント</th>
                </tr>
              </thead>
              <tbody>
                {hits.map((h) => {
                  const disease = region.type === 'loss' ? h.region.hiDisease : h.region.tsDisease;
                  const dUrl = disease ? diseaseUrl(disease) : null;
                  const range = formatRange(h.region.chrom, h.region.start, h.region.end);
                  return (
                    <tr key={h.region.id} className={isEvidence(h.score) ? 'region-evidence' : undefined}>
                      <td>
                        <a
                          href={regionUrl(h.region.id)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`${h.region.id}（${range}）を開く`}
                          className="strong"
                        >
                          {h.region.name}
                        </a>
                        <div className="small mono">{h.region.id}</div>
                      </td>
                      <ScoreCell score={h.region.hi} />
                      <ScoreCell score={h.region.ts} />
                      <td className="num" title={`${(h.region.end - h.region.start).toLocaleString('en-US')} bp`}>
                        {formatMb(h.region.end - h.region.start)}
                      </td>
                      <td className="num" title={`${h.overlap.toLocaleString('en-US')} bp`}>
                        {formatMb(h.overlap)} Mb
                      </td>
                      <td className="num">{percent(h.regionFraction)}</td>
                      <td className="small mono">
                        {disease ? (
                          dUrl ? (
                            <a href={dUrl} target="_blank" rel="noopener noreferrer">
                              {disease}
                            </a>
                          ) : (
                            disease
                          )
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="small">{hitNote(h, region.type)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="hint dosage-note">
            ClinGen Dosage Sensitivity の領域キュレーション（{date} 時点の {assembly}{' '}
            一覧を同梱）との位置の重なりです。病原性を判定するものではありません。「一部が重なる」領域は、
            CNV がその領域の重要な部分（遺伝子や臨界領域）を含むかを個別に確認してください。
          </p>
          <div className="downloads">
            <button
              type="button"
              className="ghost"
              onClick={() =>
                downloadText(regionsToTsv(hits, region.type), `${stem}_clingen_regions.tsv`, 'text/tab-separated-values')
              }
            >
              領域の一覧を TSV で保存
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** ページ上部の概要カード（種類・範囲・サイズ・含まれる遺伝子の数） */
export function CnvSummary({ result, assemblyLabel, no }: Props) {
  const { region, chromosome } = result;
  const info = CNV_INFO[region.type];
  const { inside } = useCnvModel(result);
  const regionHits = useRegionHits(result);
  const evidence = regionHits.filter((h) => isEvidence(h.score));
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
        <div>
          <dt>重なる ClinGen の領域</dt>
          <dd>
            {regionDataDate(result.assembly)
              ? `${regionHits.length}（うち ${relevantScoreName(region.type)} score 1〜3: ${evidence.length}）`
              : '—'}
          </dd>
        </div>
      </dl>

      {evidence.length > 0 && (
        <p className="summary-description region-callout">
          {evidence.slice(0, 3).map((h) => (
            <span key={h.region.id}>
              <strong>{h.region.name}</strong> — {hitNote(h, region.type)}
              <br />
            </span>
          ))}
          {evidence.length > 3 && `ほか ${evidence.length - 3} 件`}
        </p>
      )}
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

      <RegionPanel result={result} no={no} />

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
        const regions = r ? matchRegions(r.region, dosageRegions(r.assembly)) : [];
        return { entry: e, hits, regions };
      }),
    [entries],
  );

  const exportable = rows.filter(
    (
      r,
    ): r is {
      entry: CnvEntryResult & { result: CnvResult };
      hits: NonNullable<typeof r.hits>;
      regions: RegionHit[];
    } =>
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
              <th title="Loss は HI score、Gain は TS score が 1〜3 の領域のうち、最上位のもの">ClinGen の領域</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ entry, hits, regions }) => {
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
                    <td colSpan={5} className="cnv-row-error">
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
                  <td className="small">
                    {(() => {
                      const top = regions.find((h) => isEvidence(h.score));
                      if (!top) return regions.length > 0 ? `該当なし（重なり ${regions.length}）` : '—';
                      const more = regions.filter((h) => isEvidence(h.score)).length - 1;
                      return (
                        <>
                          <strong>{top.region.name}</strong>（{relevantScoreName(r.region.type)} {top.score}・
                          {REGION_RELATION_LABEL[top.relation]}）{more > 0 && ` ほか ${more}`}
                        </>
                      );
                    })()}
                  </td>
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

      {rows.some((r) => r.regions.length > 0) && (
        <div className="downloads">
          <button
            type="button"
            className="ghost"
            onClick={() =>
              downloadText(
                allRegionsToTsv(
                  rows.flatMap((r) =>
                    r.entry.result
                      ? [{ no: r.entry.index + 1, region: r.entry.result.region, hits: r.regions }]
                      : [],
                  ),
                ),
                'CNV_clingen_regions_all.tsv',
                'text/tab-separated-values',
              )
            }
          >
            全 CNV の ClinGen 領域を TSV で保存
          </button>
        </div>
      )}
    </section>
  );
}
