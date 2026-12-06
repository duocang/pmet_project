'use client';

import { A, Arrow, ArrowHead, B, Card, INK, LINE, Lines, Promoter, SOFT, Step, useWords } from './kit';

const SVG = 'block h-auto w-full select-none font-sans';

/** 1. The question: do two motifs meet in your genes' promoters more often than in all of them? */
export function QuestionFigure() {
  const w = useWords();
  // Your cluster: 4 of 5 genes have both motifs.
  const mine: [number, 'a' | 'b'][][] = [
    [[0.25, 'a'], [0.6, 'b']],
    [[0.55, 'b'], [0.8, 'a']],
    [[0.15, 'a'], [0.4, 'b']],
    [[0.7, 'a']],
    [[0.35, 'b'], [0.62, 'a']],
  ];
  // All promoters: few have both.
  const all: [number, 'a' | 'b'][][] = [[[0.3, 'a']], [], [[0.65, 'b']], [[0.2, 'a'], [0.75, 'b']], [], [[0.5, 'a']]];
  const bar = (x: number, y: number, share: number, label: string) => (
    <g>
      <rect x={x} y={y} width="270" height="10" rx="5" fill="rgb(var(--slate-100))" />
      <rect x={x} y={y} width={270 * share} height="10" rx="5" fill={INK} />
      <text x={x} y={y + 28} className="fill-slate-700 text-[12.5px]">
        {label}
      </text>
    </g>
  );
  return (
    <svg viewBox="0 0 760 360" className={SVG} role="img" aria-label={w('PMET 问的是什么', 'The question PMET asks')}>
      <ArrowHead />
      <Card x={10} y={10} w={360} h={250} title={w('你的基因（一个 cluster）', 'Your genes (one cluster)')} sub={w('它们的启动子', 'their promoters')} />
      {mine.map((sites, i) => (
        <Promoter key={i} x={80} y={84 + i * 32} width={250} sites={sites} label={w(`基因 ${i + 1}`, `gene ${i + 1}`)} />
      ))}
      <Card x={390} y={10} w={360} h={250} title={w('全部启动子（背景）', 'All promoters (background)')} sub={w('基因组里所有基因，这里只画几个', 'every gene in the genome; a few shown')} />
      {all.map((sites, i) => (
        <Promoter key={i} x={460} y={80 + i * 26} width={250} sites={sites} faint />
      ))}
      <text x={585} y={246} textAnchor="middle" className="fill-slate-500 text-[12px]">
        …
      </text>

      {bar(45, 282, 0.8, w('4 / 5 个基因同时有 A 和 B', '4 of 5 genes have both A and B'))}
      {bar(435, 282, 0.15, w('全部启动子里只有约 15%', 'only about 15% of all promoters'))}

      <g>
        <rect x={150} y={326} width="460" height="28" rx="14" fill={SOFT} stroke={INK} strokeOpacity="0.35" />
        <text x={380} y={345} textAnchor="middle" className="text-[12.5px]" fill={INK}>
          {w('超几何检验：这么多，是不是偶然？ → p 值 → 多重检验校正', 'Hypergeometric test: more than chance? → p value → corrected for many tests')}
        </text>
      </g>
      <g transform="translate(218 32)" className="text-[11.5px]">
        <rect x="0" y="-8" width="14" height="8" rx="2" fill={A} />
        <text x="20" y="0" className="fill-slate-600">motif A</text>
        <rect x="80" y="-8" width="14" height="8" rx="2" fill={B} />
        <text x="100" y="0" className="fill-slate-600">motif B</text>
      </g>
    </svg>
  );
}

/** 2. Two stages: an index built once, then a quick test for each gene list. */
export function StagesFigure() {
  const w = useWords();
  return (
    <svg viewBox="0 0 760 420" className={SVG} role="img" aria-label={w('PMET 的两步', 'The two stages of PMET')}>
      <ArrowHead />
      <Card x={10} y={10} w={340} h={400} title={w('第 1 步 · 建索引', 'Stage 1 · Index')} sub={w('每个基因组 × motif 库只做一次', 'once per genome × motif library')} />
      <g transform="translate(26 74)">
        <rect width="308" height="34" rx="6" fill="rgb(var(--slate-50))" />
        <text x="12" y="21" className="fill-slate-700 text-[11.5px]">
          {w('输入：基因组 FASTA · 注释 GFF3 · motif 库 MEME', 'In: genome FASTA · annotation GFF3 · motifs MEME')}
        </text>
      </g>
      <Step x={26} y={140} n={1} lines={[w('取启动子：每个基因 TSS 上游 1 kb', 'Take promoters: 1 kb upstream of each TSS'), w('（可加 5′ UTR，遇到相邻基因就停）', '(5′ UTR optional; stops at the next gene)')]} />
      <Step x={26} y={196} n={2} lines={[w('扫描：找出每个 motif 的命中位点', 'Scan: find the sites of every motif')]} />
      <Step x={26} y={234} n={3} lines={[w('打分：按命中强弱和数量给启动子打分，', 'Score: rate each promoter by its sites,'), w('每个 motif 只留最强的 5000 个启动子', 'keep the best 5000 promoters per motif')]} />
      <g transform="translate(26 358)">
        <rect width="308" height="38" rx="19" fill={SOFT} stroke={INK} strokeOpacity="0.35" />
        <text x="154" y="24" textAnchor="middle" className="text-[12.5px] font-semibold" fill={INK}>
          {w('索引：可以反复使用', 'Index: used again and again')}
        </text>
      </g>

      <Card x={410} y={10} w={340} h={400} title={w('第 2 步 · 配对检验', 'Stage 2 · Pair test')} sub={w('每份基因列表都做，几秒到几分钟', 'for each gene list; seconds to minutes')} tone="soft" />
      <g transform="translate(426 74)">
        <rect width="308" height="34" rx="6" fill="var(--surface)" />
        <text x="12" y="21" className="fill-slate-700 text-[11.5px]">
          {w('输入：你的基因列表（cluster + 基因）', 'In: your gene list (cluster + gene)')}
        </text>
      </g>
      <Step x={426} y={140} n={1} lines={[w('每两个 motif 一组，取两个都在', 'For every two motifs, the promoters in'), w('前 5000 里的启动子', 'both top-5000 lists')]} />
      <Step x={426} y={196} n={2} lines={[w('两个命中重叠太多、可能是同一个', 'Drop hits that overlap too much to be'), w('位点时，去掉重复的那个', 'two sites (IC threshold)')]} />
      <Step x={426} y={252} n={3} lines={[w('超几何检验：在你的 cluster 里', 'Hypergeometric test: are they more'), w('是不是比背景多', 'common in your cluster?')]} />
      <Step x={426} y={308} n={4} lines={[w('多重检验校正：BH、Bonferroni、', 'Correct for many tests: BH, Bonferroni,'), w('全局 Bonferroni 三列', 'global Bonferroni')]} />
      <g transform="translate(426 358)">
        <rect width="308" height="38" rx="19" fill={INK} />
        <text x="154" y="24" textAnchor="middle" className="text-[12.5px] font-semibold" fill="var(--on-primary)">
          {w('结果：motif 对、p 值、基因，以及热图', 'Result: motif pairs, p values, genes, heatmaps')}
        </text>
      </g>

      <text x={180} y={330} textAnchor="middle" className="fill-slate-500 text-[11.5px]">
        {w('换一份基因列表，只重做第 2 步', 'A new gene list repeats only stage 2')}
      </text>
      {/* The index feeds the pair test: out of the pill, up the gap between the cards, into stage 2. */}
      <Arrow d="M334 377H372Q380 377 380 369V156Q380 148 388 148H405" />
    </svg>
  );
}

/** 3. The three ways in on the website, all into the same pair test. */
export function ModesFigure() {
  const w = useWords();
  const modes = [
    {
      title: w('使用内置物种', 'Built-in species'),
      lines: [w('只上传基因列表', 'Upload a gene list only'), w('21 个植物物种 × 5 个 motif 库，', '21 plant species × 5 motif'), w('索引已预先建好', 'libraries, already indexed')],
      step: w('直接用现成索引', 'Uses a ready index'),
    },
    {
      title: w('上传基因组', 'Your own genome'),
      lines: [w('基因组 FASTA + 注释 GFF3', 'Genome FASTA + GFF3'), w('+ motif 库 MEME + 基因列表', '+ motifs MEME + gene list')],
      step: w('取启动子 → 建索引', 'Promoters → index'),
    },
    {
      title: w('Peak / 区段序列', 'Peaks / intervals'),
      lines: [w('区段 FASTA（ATAC、ChIP-seq peak）', 'Interval FASTA (ATAC, ChIP peaks)'), w('+ motif 库 MEME + 区段列表', '+ motifs MEME + interval list')],
      step: w('区段本身 → 建索引', 'Intervals → index'),
    },
  ];
  return (
    <svg viewBox="0 0 760 380" className={SVG} role="img" aria-label={w('三种分析模式', 'Three ways to run PMET')}>
      <ArrowHead />
      {modes.map((m, i) => {
        const x = 10 + i * 250;
        return (
          <g key={m.title}>
            <Card x={x} y={10} w={240} h={150} title={m.title} />
            <Lines x={x + 16} y={60} lines={m.lines} className="fill-slate-600 text-[12px]" />
            <rect x={x + 16} y={118} width="208" height="28" rx="14" fill="rgb(var(--slate-100))" />
            <text x={x + 120} y={136} textAnchor="middle" className="fill-slate-700 text-[12px]">
              {m.step}
            </text>
            {/* The side ways bend into the middle one, which alone carries the arrowhead. */}
            {i !== 1 && <path d={`M${x + 120} 162C${x + 120} 196 380 182 380 206`} fill="none" stroke={INK} strokeWidth="1.5" />}
          </g>
        );
      })}
      <Arrow d="M380 162V226" />
      <g transform="translate(200 228)">
        <rect width="360" height="54" rx="10" fill={SOFT} stroke={INK} strokeOpacity="0.35" />
        <text x="180" y="23" textAnchor="middle" className="text-[13.5px] font-semibold" fill={INK}>
          {w('配对检验（同一个引擎）', 'Pair test (one engine for all)')}
        </text>
        <text x="180" y="42" textAnchor="middle" className="fill-slate-600 text-[11.5px]">
          {w('每个 cluster、每两个 motif 做超几何检验', 'a hypergeometric test per cluster and motif pair')}
        </text>
      </g>
      <Arrow d="M380 284V310" />
      <g transform="translate(250 312)">
        <rect width="260" height="36" rx="18" fill={INK} />
        <text x="130" y="23" textAnchor="middle" className="text-[12.5px] font-semibold" fill="var(--on-primary)">
          {w('motif 对 + 热图 + 位点', 'Motif pairs, heatmaps, sites')}
        </text>
      </g>
      <text x={380} y={372} textAnchor="middle" className="fill-slate-500 text-[11px]">
        {w('命令行另有 elements：索引 UTR、CDS、外显子等区段（见下图）', 'The command line also has elements: UTRs, CDS, exons and more (below)')}
      </text>
    </svg>
  );
}

/** 4. What each -e option of `pmet elements` indexes, on one gene. */
export function ElementsFigure() {
  const w = useWords();
  const X = 150; // where the gene starts
  // Parts of the gene, in drawing units from X.
  const parts = {
    utr5: [0, 40],
    cds1: [40, 110],
    cds2: [170, 250],
    cds3: [310, 370],
    utr3: [370, 420],
  } as const;
  const exons = [
    [0, 110],
    [170, 250],
    [310, 420],
  ] as const;
  const Y0 = 78;
  const ROW = 46;
  const skeleton = (y: number) => (
    <g>
      {exons.map(([a, b]) => (
        <rect key={a} x={X + a} y={y - 9} width={b - a} height="18" rx="3" fill="none" stroke={LINE} strokeDasharray="3 3" />
      ))}
      <path d={`M${X + 110} ${y}L${X + 140} ${y - 8}L${X + 170} ${y}M${X + 250} ${y}L${X + 280} ${y - 8}L${X + 310} ${y}`} fill="none" stroke={LINE} />
    </g>
  );
  const on = (y: number, spans: readonly (readonly [number, number])[], key: string) =>
    spans.map(([a, b]) => <rect key={`${key}${a}`} x={X + a} y={y - 9} width={b - a} height="18" rx="3" fill={INK} opacity="0.85" />);
  const rows = [
    { flag: '-e 5UTR', spans: [parts.utr5], note: w('5′ UTR', 'the 5′ UTR') },
    { flag: '-e 3UTR', spans: [parts.utr3], note: w('3′ UTR', 'the 3′ UTR') },
    { flag: '-e CDS', spans: [parts.cds1, parts.cds2, parts.cds3], note: w('每段编码区，不含 UTR 和内含子', 'each coding part; no UTRs, no introns') },
    { flag: '-e exon', spans: exons, note: w('每个完整外显子，含 UTR', 'each whole exon, UTRs included') },
    { flag: '-e mRNA', spans: [[0, 420]] as const, note: w('TSS 到 TTS 一整段，含内含子', 'TSS to TTS in one piece, with introns') },
  ];
  return (
    <svg viewBox="0 0 760 392" className={SVG} role="img" aria-label={w('elements 每个 -e 选项索引的区段', 'What each -e option of elements indexes')}>
      {/* The gene itself. */}
      <text x={20} y={Y0 - 30} className="fill-slate-900 text-[13px] font-semibold">
        {w('一个基因', 'One gene')}
      </text>
      <rect x={X - 80} y={Y0 - 9} width="80" height="18" rx="3" fill="rgb(var(--slate-100))" />
      <text x={X - 40} y={Y0 + 4} textAnchor="middle" className="fill-slate-500 text-[10.5px]">
        {w('启动子', 'promoter')}
      </text>
      {Object.entries(parts).map(([k, [a, b]]) => (
        <g key={k}>
          <rect x={X + a} y={Y0 - 9} width={b - a} height="18" rx="3" fill={k.startsWith('utr') ? 'rgb(var(--primary-100))' : 'rgb(var(--primary-300))'} />
          <text x={X + (a + b) / 2} y={Y0 + 4} textAnchor="middle" className="fill-slate-900 text-[10.5px]">
            {k === 'utr5' ? "5′UTR" : k === 'utr3' ? "3′UTR" : 'CDS'}
          </text>
        </g>
      ))}
      <path d={`M${X + 110} ${Y0}L${X + 140} ${Y0 - 10}L${X + 170} ${Y0}M${X + 250} ${Y0}L${X + 280} ${Y0 - 10}L${X + 310} ${Y0}`} fill="none" className="stroke-slate-400" />
      <text x={X + 140} y={Y0 - 16} textAnchor="middle" className="fill-slate-500 text-[10px]">
        {w('内含子', 'intron')}
      </text>
      <text x={X} y={Y0 - 16} textAnchor="middle" className="fill-slate-700 font-mono text-[10px]">TSS</text>
      <text x={X + 420} y={Y0 - 16} textAnchor="middle" className="fill-slate-700 font-mono text-[10px]">TTS</text>

      {rows.map((r, i) => {
        const y = Y0 + 56 + i * ROW;
        return (
          <g key={r.flag}>
            <text x={20} y={y + 4} className="font-mono text-[12px] font-semibold" fill={INK}>
              {r.flag}
            </text>
            {skeleton(y)}
            {on(y, r.spans, r.flag)}
            <text x={X + 440} y={y + 4} className="fill-slate-600 text-[12px]">
              {r.note}
            </text>
          </g>
        );
      })}
      <Lines
        x={20}
        y={Y0 + 56 + 5 * ROW + 2}
        gap={16}
        className="fill-slate-500 text-[11px]"
        lines={[
          w('启动子不由 elements 生成，它来自 pmet promoter。-e mRNA 加 -m No 时只取 CDS 起点到终点。', 'Promoters come from pmet promoter, not elements. With -m No, -e mRNA spans CDS start to CDS end.'),
          w('-S longest 先把每个基因缩成最长的转录本；-S merged 合并所有转录本的区段。', '-S longest keeps one isoform per gene; -S merged unions the parts of all isoforms.'),
        ]}
      />
    </svg>
  );
}
