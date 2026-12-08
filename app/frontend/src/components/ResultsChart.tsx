import type { PollResults } from '../api';

/**
 * Horizontal bar chart of vote counts: one series, one color, so no legend.
 * Bar length = share of all votes; the count and share sit at the bar tip
 * (text colors, not the bar color). "Your vote" is shown as text, never by
 * color alone. Bars grow in on first show and glide when votes arrive.
 */
export function ResultsChart({ results, showTotal = true }: { results: PollResults; showTotal?: boolean }) {
  const total = results.totalVotes;
  const pct = (votes: number) => (total === 0 ? 0 : Math.round((votes / total) * 100));

  return (
    <figure className="chart">
      {(showTotal || total === 0) && (
        <figcaption className="chart-caption">
          {total === 0 ? 'No votes yet. Bars appear as students answer.' : `${total} ${total === 1 ? 'vote' : 'votes'} so far`}
        </figcaption>
      )}
      <ul className="bars">
        {results.options.map((o) => {
          const mine = results.myVote === o.id;
          const share = total === 0 ? 0 : o.votes / total;
          return (
            <li key={o.id} className="bar-row" title={`${o.text}: ${o.votes} ${o.votes === 1 ? 'vote' : 'votes'} (${pct(o.votes)}%)`}>
              <div className="bar-label">
                <span>{o.text}</span>
                {mine && <span className="mine-tag">✓ Your vote</span>}
              </div>
              <div className="bar-track">
                <div className="bar" style={{ width: `calc((100% - 5.5rem) * ${share})` }} />
                <span className="bar-value">
                  {o.votes}
                  {total > 0 && <span className="bar-pct"> · {pct(o.votes)}%</span>}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <details className="table-view">
        <summary>Show as table</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Option</th>
              <th scope="col">Votes</th>
              <th scope="col">Share</th>
            </tr>
          </thead>
          <tbody>
            {results.options.map((o) => (
              <tr key={o.id}>
                <td>
                  {o.text}
                  {results.myVote === o.id && ' (your vote)'}
                </td>
                <td className="num">{o.votes}</td>
                <td className="num">{pct(o.votes)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
