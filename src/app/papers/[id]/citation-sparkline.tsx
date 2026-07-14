/** 수용 곡선(§2.4): {연도:수} → 48px 높이 미니 막대. 대형 논문은 상위 1만 표본임을 title로 고지. */
export function CitationSparkline({ years }: { years: Record<string, number> }) {
  const entries = Object.entries(years)
    .map(([y, n]) => [Number(y), n] as const)
    .sort((a, b) => a[0] - b[0]);
  if (entries.length === 0) return null;
  const max = Math.max(...entries.map(([, n]) => n));
  const w = 6, gap = 2;
  return (
    <svg
      width={entries.length * (w + gap)}
      height={48}
      aria-label="연도별 인용 유입(대형 논문은 상위 1만 표본)"
      role="img"
    >
      <title>연도별 인용 유입(대형 논문은 상위 1만 표본)</title>
      {entries.map(([y, n], i) => (
        <g key={y}>
          <rect
            x={i * (w + gap)}
            y={40 - (n / max) * 36}
            width={w}
            height={(n / max) * 36}
            fill="#5b8cff"
          />
          {(y % 5 === 0 || i === entries.length - 1) && (
            <text x={i * (w + gap)} y={48} fontSize={7} fill="#8a94ad">
              {String(y).slice(2)}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}
